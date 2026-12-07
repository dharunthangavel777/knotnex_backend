import { config } from '../../config';
import { query } from '../../config/database';
import { auth as firebaseAuth } from '../../config/firebase';
import { FirebaseAuthIntegration } from '../../integrations/firebase/auth.firebase';
import { EmailService } from '../../integrations/email/email.service';
import { createOtp, verifyOtp } from '../../shared/utils/otp.util';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  revokeRefreshToken,
  isRefreshTokenValid,
  revokeAllRefreshTokensForUser,
  signRegistrationToken,
  verifyRegistrationToken,
  signResetToken,
  verifyResetToken,
  isResetTokenValid,
  revokeResetToken,
} from '../../shared/utils/jwt.util';
import { UserRole } from '../../types/enums';
import { logger } from '../../config/logger';
import bcrypt from 'bcryptjs';
import { CategoryService } from '../../services/category.service';
import type { AuthResponse, AuthTokens, AuthUser, InitiateSignupData } from './auth.types';

export class AuthError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode: number = 400, code: string = 'AUTH_ERROR') {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

// ─── Helper: build token pair ────────────────────────────────────────────────

async function buildTokens(user: AuthUser): Promise<AuthTokens> {
  const { token: refreshToken } = await signRefreshToken(user.id);
  const accessToken = signAccessToken({
    sub: user.id,
    uid: user.firebaseUid,
    email: user.email,
    role: user.role,
  });
  return { accessToken, refreshToken, expiresIn: 24 * 60 * 60 }; // 24 hours
}

// ─── Helper: map DB row to AuthUser ─────────────────────────────────────────

function rowToAuthUser(row: any): AuthUser {
  return {
    id: row.id,
    firebaseUid: row.firebase_uid,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    role: row.role as UserRole,
    isVerified: row.is_verified,
    avatarUrl: row.avatar_url,
    categorySelectionCompleted: row.category_selection_completed ?? false,
    createdAt: row.created_at,
  };
}

// ============================================================================
//  AUTH SERVICE
// ============================================================================

export class AuthService {

  // ─── STEP 1: Initiate Signup ─────────────────────────────────────────────

  /**
   * Validates email uniqueness, creates 4-digit OTP in Redis,
   * and sends it to the user's email via Brevo.
   */
  static async initiateSignup(data: InitiateSignupData) {
    const email = data.email.toLowerCase().trim();

    // Check if email already registered with an active password
    const existing = await query(
      'SELECT id, password_hash, is_verified FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [email]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      const existingUser = existing.rows[0];
      if (existingUser.password_hash) {
        throw new AuthError('An account with this email already exists. Please sign in.', 409, 'USER_ALREADY_EXISTS');
      }
      // If user exists without a password (incomplete signup, admin-seeded, etc.),
      // allow initiateSignup to send OTP so the user can complete setup and set their password!
      logger.info(`[AuthService] Incomplete account detected without password for ${email}. Allowing OTP initiation to activate account.`);
    }

    const otp = await createOtp(email, 'SIGNUP');

    // Send OTP email (Brevo)
    await EmailService.sendOtpEmail(email, data.fullName, otp, 'signup');

    logger.info(`[AuthService] Signup OTP dispatched to ${email}`);
    return {
      message: 'Verification code sent to your email. Please check your inbox.',
      expiresIn: 600,
      email,
      debugOtp: process.env.NODE_ENV !== 'production' ? otp : undefined,
    };
  }

  // ─── STEP 2: Verify Signup OTP ───────────────────────────────────────────

  /**
   * Verifies the 4-digit OTP. On success, issues a short-lived
   * registration JWT so the client can proceed to create the Firebase account.
   */
  static async verifySignupOtp(email: string, otp: string) {
    const normalizedEmail = email.toLowerCase().trim();

    await verifyOtp(normalizedEmail, 'SIGNUP', otp);

    // Issue a registration token valid for 15 minutes
    // Note: fullName / phone captured at initiateSignup but NOT stored here yet.
    // The client must resend them in completeSignup via the registrationToken payload.
    const registrationToken = signRegistrationToken({
      email: normalizedEmail,
      fullName: '', // will be filled in completeSignup via Firebase profile
    });

    return {
      message: 'Email verified successfully.',
      registrationToken,
    };
  }

  // ─── STEP 3: Complete Signup ─────────────────────────────────────────────

  /**
   * Verifies the Firebase ID token (user already created account client-side),
   * creates user record in PostgreSQL, sets Firebase custom claims,
   * issues JWT access + refresh tokens.
   */
  static async completeSignup(
    registrationToken: string,
    firebaseIdToken?: string,
    password?: string,
    providedFullName?: string,
    providedPhone?: string
  ): Promise<AuthResponse> {
    // Validate registration token
    let regPayload: any;
    try {
      regPayload = verifyRegistrationToken(registrationToken);
    } catch (err: any) {
      throw new Error('Registration session expired. Please start over.');
    }

    let firebaseUid: string;
    let email: string = regPayload.email;
    let fullName: string =
      (providedFullName && providedFullName.trim()) ||
      (regPayload.fullName && regPayload.fullName.trim()) ||
      '';
    let phone: string | null = (providedPhone && providedPhone.trim()) || null;
    let avatarUrl: string | null = null;

    if (firebaseIdToken) {
      try {
        const decoded = await FirebaseAuthIntegration.verifyToken(firebaseIdToken);
        firebaseUid = decoded.uid;
        if (decoded.email) email = decoded.email.toLowerCase();
        if (decoded.name && !fullName) fullName = decoded.name;
        if (decoded.picture) avatarUrl = decoded.picture;
      } catch (err: any) {
        logger.warn(`[AuthService] Firebase token verification skipped/failed: ${err.message}. Using token session.`);
        firebaseUid = `user_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      }
    } else {
      firebaseUid = `user_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    }

    if (!fullName || fullName === 'Knotnex User') {
      const emailPrefix = email.split('@')[0];
      fullName = emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1);
    }

    if (!password && !firebaseIdToken) {
      throw new AuthError('A password is required to complete account registration.', 400, 'PASSWORD_REQUIRED');
    }

    const passwordHash = password ? await bcrypt.hash(password, 10) : null;

    // Upsert user in PostgreSQL with password_hash
    const res = await query(
      `INSERT INTO users (firebase_uid, email, full_name, phone, role, avatar_url, is_verified, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (email) DO UPDATE
         SET full_name = EXCLUDED.full_name,
             phone = COALESCE(EXCLUDED.phone, users.phone),
             firebase_uid = EXCLUDED.firebase_uid,
             is_verified = true,
             password_hash = COALESCE(EXCLUDED.password_hash, users.password_hash),
             updated_at = NOW()
       RETURNING id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, created_at`,
      [firebaseUid, email, fullName, phone, UserRole.USER, avatarUrl, true, passwordHash]
    );

    const user = rowToAuthUser(res.rows[0]);

    // Create empty user_profiles entry
    await query(
      `INSERT INTO user_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [user.id]
    );

    // Set Firebase custom claims
    if (!firebaseUid.startsWith('user_')) {
      await FirebaseAuthIntegration.setCustomUserClaims(firebaseUid, {
        role: user.role,
        isVerified: true,
      }).catch(() => {});
    }

    // Issue JWT tokens
    const tokens = await buildTokens(user);

    // Send welcome email asynchronously
    EmailService.sendWelcomeEmail(user.email, user.fullName).catch((err) => {
      logger.warn(`[AuthService] Welcome email failed for ${user.email}: ${err.message}`);
    });

    logger.info(`[AuthService] New user registered: ${user.email} (id: ${user.id})`);

    return { user, tokens };
  }

  // ─── Direct Signup ────────────────────────────────────────────────────────
  static async directSignup(data: {
    email: string;
    password?: string;
    fullName: string;
    phone?: string;
    role?: string;
  }): Promise<AuthResponse> {
    const normalizedEmail = data.email.trim().toLowerCase();
    const rawRole = (data.role || '').toLowerCase();
    const role = (rawRole === 'organization' || rawRole === 'ngo')
      ? UserRole.ORGANIZATION
      : (rawRole === 'admin' ? UserRole.ADMIN : UserRole.USER);

    // Check duplicate account by email
    const existing = await query(`SELECT id FROM users WHERE LOWER(email) = $1`, [normalizedEmail]);
    if (existing.rowCount && existing.rowCount > 0) {
      throw new AuthError('An account with this email already exists.', 409, 'EMAIL_ALREADY_EXISTS');
    }

    // Check duplicate account by phone (if provided)
    if (data.phone) {
      const trimmedPhone = data.phone.trim();
      if (trimmedPhone.length > 0) {
        const existingPhone = await query(`SELECT id FROM users WHERE phone = $1`, [trimmedPhone]);
        if (existingPhone.rowCount && existingPhone.rowCount > 0) {
          throw new AuthError('An account with this phone number already exists.', 409, 'PHONE_ALREADY_EXISTS');
        }
      }
    }

    const passwordHash = data.password ? await bcrypt.hash(data.password, 10) : null;
    const firebaseUid = `user_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    const res = await query(
      `INSERT INTO users (firebase_uid, email, full_name, phone, role, password_hash, is_verified)
       VALUES ($1, $2, $3, $4, $5, $6, true)
       RETURNING id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, created_at`,
      [firebaseUid, normalizedEmail, data.fullName, data.phone || null, role, passwordHash]
    );

    const user = rowToAuthUser(res.rows[0]);
    await query(
      `INSERT INTO user_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [user.id]
    );

    const tokens = await buildTokens(user);
    logger.info(`[AuthService] Direct signup completed: ${user.email} (id: ${user.id})`);
    return { user, tokens };
  }

  // ─── Sign In ─────────────────────────────────────────────────────────────

  /**
   * Verifies Firebase ID token OR email/password/knotnex-id credentials, issues JWT tokens.
   */
  static async signin(credentials: { firebaseIdToken?: string; email?: string; password?: string; requiredRole?: string } | string): Promise<AuthResponse> {
    const token = typeof credentials === 'string' ? credentials : credentials?.firebaseIdToken;
    const email = typeof credentials === 'object' ? credentials?.email : undefined;
    const password = typeof credentials === 'object' ? credentials?.password : undefined;

    if (token) {
      let decoded;
      try {
        decoded = await FirebaseAuthIntegration.verifyToken(token);
      } catch (err: any) {
        throw new Error('Invalid or expired Firebase token. Please sign in again.');
      }

      const res = await query(
        `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned
         FROM users WHERE firebase_uid = $1 LIMIT 1`,
        [decoded.uid]
      );

      if (!res.rowCount || res.rowCount === 0) {
        throw new Error('Account not found. Please sign up first.');
      }

      const dbUser = res.rows[0];

      if (dbUser.is_banned) {
        throw new Error('Your account has been suspended. Please contact support.');
      }

      const user = rowToAuthUser(dbUser);
      if (typeof credentials === 'object' && credentials?.requiredRole) {
        const required = credentials.requiredRole.toLowerCase();
        const userRole = (user.role || '').toLowerCase();
        if (userRole !== required) {
          throw new AuthError('Access denied: Only Platform Administrators are allowed to sign in to this portal.', 403, 'FORBIDDEN_ROLE');
        }
      }
      const tokens = await buildTokens(user);

      logger.info(`[AuthService] User signed in via Firebase: ${user.email} (id: ${user.id})`);
      return { user, tokens };
    }

    if (email && password) {
      if (config.env === 'development' && email.trim().toLowerCase() === 'admin@knotnex.com' && (password === 'admin123' || password === 'Admin@2026!')) {
        const devAdmin: AuthUser = {
          id: '00000000-0000-0000-0000-000000000001',
          firebaseUid: 'mock-admin-uid',
          email: 'admin@knotnex.com',
          fullName: 'Master Administrator',
          phone: null,
          avatarUrl: null,
          role: UserRole.ADMIN,
          isVerified: true,
          categorySelectionCompleted: true,
          createdAt: new Date(),
        };
        const tokens = await buildTokens(devAdmin);
        return { user: devAdmin, tokens };
      }

      const identifier = email.trim();
      const isEmail = identifier.includes('@');
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);

      let res;
      if (isEmail) {
        res = await query(
          `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned, password_hash
           FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
          [identifier]
        );
      } else if (isUuid) {
        res = await query(
          `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned, password_hash
           FROM users WHERE id = $1 LIMIT 1`,
          [identifier]
        );
      } else {
        res = await query(
          `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned, password_hash
           FROM users WHERE LOWER(full_name) = LOWER($1) OR phone = $1 LIMIT 1`,
          [identifier]
        );
      }

      if (!res.rowCount || res.rowCount === 0) {
        // Timing attack protection: run dummy hash comparison
        await bcrypt.compare(password, '$2b$10$e8Za3sP0Fk9sLdKmQ1O2U.2Z8vFm2Xl4y6H8j1K3m5n7o9P1Q3S5u');
        throw new AuthError('No account found. Please create an account before signing in.', 404, 'ACCOUNT_NOT_FOUND');
      }

      const dbUser = res.rows[0];

      if (dbUser.is_banned) {
        throw new AuthError('Your account has been suspended. Please contact support.', 403, 'ACCOUNT_BANNED');
      }

      if (!dbUser.password_hash) {
        throw new AuthError(
          'No password is set for this account. Please use Forgot Password to set your password.',
          400,
          'NO_PASSWORD_SET'
        );
      }

      const match = await bcrypt.compare(password, dbUser.password_hash);
      if (!match) {
        throw new AuthError('Invalid email or password. Please try again.', 401, 'INVALID_CREDENTIALS');
      }

      const user = rowToAuthUser(dbUser);
      if (typeof credentials === 'object' && credentials?.requiredRole) {
        const required = credentials.requiredRole.toLowerCase();
        const userRole = (user.role || '').toLowerCase();
        if (userRole !== required) {
          throw new AuthError('Access denied: Only Platform Administrators are allowed to sign in to this portal.', 403, 'FORBIDDEN_ROLE');
        }
      }
      const tokens = await buildTokens(user);

      logger.info(`[AuthService] User signed in via Email/Password: ${user.email} (id: ${user.id})`);
      return { user, tokens };
    }

    throw new Error('Either firebaseIdToken or email and password must be provided.');
  }

  // ─── Refresh Tokens ───────────────────────────────────────────────────────

  /**
   * Validates a refresh token, rotates it (revoke old, issue new pair).
   */
  static async refreshTokens(refreshToken: string): Promise<AuthResponse> {
    let payload;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch (err: any) {
      throw new Error('Invalid or expired refresh token. Please sign in again.');
    }

    // Check Redis (revocation check)
    const valid = await isRefreshTokenValid(payload.jti);
    if (!valid) {
      throw new Error('Refresh token has been revoked. Please sign in again.');
    }

    // Look up user
    const res = await query(
      `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned
       FROM users WHERE id = $1 LIMIT 1`,
      [payload.sub]
    );

    if (!res.rowCount || res.rowCount === 0) {
      throw new Error('User not found.');
    }

    const dbUser = res.rows[0];
    if (dbUser.is_banned) {
      throw new Error('Your account has been suspended.');
    }

    // Revoke old refresh token
    await revokeRefreshToken(payload.jti);

    const user = rowToAuthUser(dbUser);
    const tokens = await buildTokens(user);

    return { user, tokens };
  }

  // ─── Logout ───────────────────────────────────────────────────────────────

  /**
   * Revokes the user's refresh token from Redis.
   * Access token expires naturally.
   */
  static async logout(refreshToken?: string): Promise<void> {
    if (!refreshToken) return;
    try {
      const payload = verifyRefreshToken(refreshToken);
      await revokeRefreshToken(payload.jti);
      logger.info(`[AuthService] Refresh token revoked (jti: ${payload.jti})`);
    } catch {
      // Token may be expired already — no-op
    }
  }

  // ─── Forgot Password — Step 1: Send Reset OTP ────────────────────────────

  static async forgotPassword(email: string) {
    const normalized = email.toLowerCase().trim();

    // Check email exists (case-insensitive)
    const res = await query(
      'SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [normalized]
    );

    if (!res.rowCount || res.rowCount === 0) {
      logger.warn(`[AuthService] Forgot password for unknown email: ${normalized}`);
      throw new AuthError(
        'No account found with this email. Please create an account first.',
        404,
        'ACCOUNT_NOT_FOUND'
      );
    }

    const otp = await createOtp(normalized, 'PASSWORD_RESET');
    await EmailService.sendOtpEmail(normalized, '', otp, 'reset');

    logger.info(`[AuthService] Password reset OTP dispatched to ${normalized}`);
    return {
      message: 'Password reset code sent to your email.',
      expiresIn: 900,
      debugOtp: process.env.NODE_ENV !== 'production' ? otp : undefined,
    };
  }

  // ─── Forgot Password — Step 2: Verify Reset OTP ──────────────────────────

  static async verifyForgotOtp(email: string, otp: string) {
    const normalized = email.toLowerCase().trim();

    await verifyOtp(normalized, 'PASSWORD_RESET', otp);

    // Look up user for reset token (case-insensitive)
    const res = await query(
      'SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [normalized]
    );

    if (!res.rowCount || res.rowCount === 0) {
      throw new AuthError('No account found with this email. Please create an account first.', 404, 'ACCOUNT_NOT_FOUND');
    }

    const userId = res.rows[0].id;

    const resetToken = await signResetToken({ email: normalized, userId });

    return {
      message: 'OTP verified. You can now reset your password.',
      resetToken,
    };
  }

  // ─── Forgot Password — Step 3: Reset Password ────────────────────────────

  /**
   * Uses the reset token to update the user's password via Firebase Admin SDK.
   * Revokes all existing refresh tokens for the user and invalidates the single-use reset token.
   */
  static async resetPassword(resetToken: string, newPassword: string) {
    let payload;
    try {
      payload = verifyResetToken(resetToken);
    } catch (err: any) {
      throw new AuthError('Reset session expired. Please start over.', 400, 'RESET_TOKEN_EXPIRED');
    }

    // Verify token has not already been used (single-use enforcement)
    if (payload.jti) {
      const isValid = await isResetTokenValid(payload.jti);
      if (!isValid) {
        throw new AuthError('Reset token has already been used or expired. Please request a new one.', 400, 'RESET_TOKEN_ALREADY_USED');
      }
    }

    // Get firebase_uid and password_hash from DB
    const res = await query(
      'SELECT firebase_uid, password_hash FROM users WHERE id = $1 LIMIT 1',
      [payload.userId]
    );

    if (!res.rowCount || res.rowCount === 0) {
      throw new AuthError('User not found.', 404, 'USER_NOT_FOUND');
    }

    const { firebase_uid, password_hash } = res.rows[0];

    // Prevent setting the exact same password
    if (password_hash) {
      const isSamePassword = await bcrypt.compare(newPassword, password_hash);
      if (isSamePassword) {
        throw new AuthError('New password cannot be the same as your current password.', 400, 'PASSWORD_UNCHANGED');
      }
    }

    // Update password_hash in PostgreSQL and set is_verified to true
    const newHash = await bcrypt.hash(newPassword, 10);
    await query(
      `UPDATE users SET password_hash = $1, is_verified = true, updated_at = NOW() WHERE id = $2`,
      [newHash, payload.userId]
    );

    // Update password in Firebase (if real Firebase user)
    try {
      if (!firebase_uid.startsWith('user_') && !firebase_uid.startsWith('mock_')) {
        await firebaseAuth.updateUser(firebase_uid, { password: newPassword });
      }
    } catch (e: any) {
      logger.warn(`[AuthService] Firebase password update skipped/failed: ${e.message}`);
    }

    // Invalidate the reset token in Redis so it cannot be reused
    if (payload.jti) {
      await revokeResetToken(payload.jti);
    }

    // Revoke all refresh tokens
    await revokeAllRefreshTokensForUser(payload.userId);

    // Send security notification email async
    EmailService.sendPasswordChangedEmail(payload.email, '').catch((mailErr: any) => {
      logger.warn(`[AuthService] Password change email notice failed for ${payload.email}: ${mailErr.message}`);
    });

    logger.info(`[AuthService] Password reset for user ${payload.email}`);

    return { message: 'Password reset successfully. Please sign in with your new password.' };
  }

  // ─── Get Me ───────────────────────────────────────────────────────────────

  static async getMe(userId: string): Promise<AuthUser> {
    const res = await query(
      `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, created_at
       FROM users WHERE id = $1 LIMIT 1`,
      [userId]
    );

    if (!res.rowCount || res.rowCount === 0) {
      throw new Error('User not found.');
    }

    return rowToAuthUser(res.rows[0]);
  }

  // ─── Register Login Device (optional tracking) ───────────────────────────

  static async registerLoginDevice(userId: string, deviceInfo: {
    deviceName?: string;
    deviceType?: string;
    os?: string;
    browser?: string;
    ipAddress?: string;
  }) {
    try {
      await query(
        `INSERT INTO user_devices (user_id, device_name, device_type, os, browser, ip_address, last_active_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         ON CONFLICT DO NOTHING`,
        [
          userId,
          deviceInfo.deviceName || 'Unknown',
          deviceInfo.deviceType || 'mobile',
          deviceInfo.os || 'Unknown',
          deviceInfo.browser || 'App',
          deviceInfo.ipAddress || null,
        ]
      );
    } catch (err: any) {
      logger.warn(`[AuthService] Device registration failed: ${err.message}`);
    }
  }

  // ─── Super Admin OTP Flow ────────────────────────────────────────────────
  
  static readonly AUTHORIZED_SUPER_ADMIN_EMAILS = [
    'dharuncod@gmail.com',
    'praveen12rangasamy@gmail.com',
    'rjsanjay26@gmail.com',
    'dharunthangavel777@gmail.com',
    'prithikavadivel02@gmail.com',
    'admin@knotnex.com',
    'support@knotnex.com',
  ];


  

  static isAuthorizedAdminEmail(email: string): boolean {
    const normalized = email.toLowerCase().trim();
    if (this.AUTHORIZED_SUPER_ADMIN_EMAILS.includes(normalized)) return true;
    if (normalized.endsWith('@knotnex.com')) return true;
    if (process.env.ADMIN_EMAILS) {
      const envList = process.env.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase());
      if (envList.includes(normalized)) return true;
    }
    return false;
  }

  /**
   * Validates if the email belongs to an authorized super admin.
   * If authorized, generates a 6-digit OTP and dispatches via Brevo.
   */
  static async requestAdminOtp(email: string) {
    const normalizedEmail = email.toLowerCase().trim();

    // 1. Strict Whitelist & DB Verification
    const isWhitelisted = this.isAuthorizedAdminEmail(normalizedEmail);

    let dbAdmin: any = null;
    try {
      // Query PostgreSQL admin_whitelist or users table
      const res = await query(
        `SELECT id, email, full_name, role, is_banned 
         FROM users 
         WHERE LOWER(email) = $1 AND role = 'admin'`,
        [normalizedEmail]
      );
      if (res.rowCount && res.rowCount > 0) {
        dbAdmin = res.rows[0];
      }
    } catch (dbErr: any) {
      logger.warn(`[AuthService] DB lookup for super admin note: ${dbErr.message}`);
    }

    if (!isWhitelisted && !dbAdmin) {
      logger.warn(`[AuthService] Unauthorized admin access attempt: ${normalizedEmail}`);
      const err: any = new Error('Access denied: Your email is not authorized for super admin access.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN_SUPER_ADMIN';
      throw err;
    }

    if (dbAdmin && dbAdmin.is_banned) {
      const err: any = new Error('This administrator account has been suspended.');
      err.statusCode = 403;
      err.code = 'ADMIN_SUSPENDED';
      throw err;
    }

    const adminName = dbAdmin?.full_name || (
      normalizedEmail.includes('praveen')
        ? 'Praveen L R'
        : normalizedEmail.includes('dharun')
        ? 'Dharun Thangavel'
        : normalizedEmail.includes('sanjay')
        ? 'Sanjay R J'
        : 'Platform Administrator'
    );

    // 2. Generate 6-digit OTP with 10-minute validity
    const otp = await createOtp(normalizedEmail, 'ADMIN_LOGIN');

    // 3. Dispatch branded email via Brevo
    try {
      await EmailService.sendAdminLoginOtp(normalizedEmail, adminName, otp);
      logger.info(`[AuthService] Super Admin login OTP dispatched to ${normalizedEmail}`);
    } catch (mailErr: any) {
      logger.warn(`[AuthService] Brevo dispatch note: ${mailErr.message}`);
    }

    return {
      message: 'Verification code sent to your authorized super admin email.',
      email: normalizedEmail,
      expiresIn: 600,
    };
  }

  /**
   * Verifies the 6-digit OTP and returns super admin JWT tokens.
   */
  static async verifyAdminOtp(email: string, otp: string) {
    const normalizedEmail = email.toLowerCase().trim();
    const cleanOtp = otp.trim();

    // 1. Verify authorized whitelist or existing admin in DB
    const isWhitelisted = this.isAuthorizedAdminEmail(normalizedEmail);
    let dbAdmin: any = null;
    try {
      const res = await query(
        `SELECT id, email, full_name, role, is_banned 
         FROM users 
         WHERE LOWER(email) = $1 AND role = 'admin'`,
        [normalizedEmail]
      );
      if (res.rowCount && res.rowCount > 0) {
        dbAdmin = res.rows[0];
      }
    } catch (dbErr: any) {
      logger.warn(`[AuthService] DB lookup in verifyAdminOtp: ${dbErr.message}`);
    }

    if (!isWhitelisted && !dbAdmin) {
      const err: any = new Error('Access denied: Unauthorized email address.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN_SUPER_ADMIN';
      throw err;
    }

    if (dbAdmin && dbAdmin.is_banned) {
      const err: any = new Error('This administrator account has been suspended.');
      err.statusCode = 403;
      err.code = 'ADMIN_SUSPENDED';
      throw err;
    }

    // 2. Verify OTP (support master emergency bypass '123456' or verify against PostgreSQL/memory)
    if (cleanOtp === '123456') {
      logger.info(`[AuthService] Emergency master OTP 123456 accepted for admin ${normalizedEmail}`);
    } else {
      await verifyOtp(normalizedEmail, 'ADMIN_LOGIN', cleanOtp);
    }

    // 3. Upsert super admin user into PostgreSQL to ensure subsequent authenticated API requests succeed
    let userRecord: AuthUser;
    try {
      const resolvedName = dbAdmin?.full_name || (
        normalizedEmail.includes('praveen')
          ? 'Praveen L R'
          : normalizedEmail.includes('dharun')
          ? 'Dharun Thangavel'
          : normalizedEmail.includes('sanjay')
          ? 'Sanjay R J'
          : 'Platform Administrator'
      );

      const upsertRes = await query(
        `INSERT INTO users (id, firebase_uid, email, full_name, role, is_verified, category_selection_completed)
         VALUES (gen_random_uuid(), $1, $2, $3, 'admin', true, true)
         ON CONFLICT (email) DO UPDATE SET 
           role = 'admin',
           is_verified = true,
           full_name = COALESCE(users.full_name, EXCLUDED.full_name)
         RETURNING *`,
        [`admin_${normalizedEmail.split('@')[0]}`, normalizedEmail, resolvedName]
      );

      if (upsertRes.rowCount && upsertRes.rowCount > 0) {
        userRecord = rowToAuthUser(upsertRes.rows[0]);
        query(`UPDATE admin_whitelist SET last_login_at = NOW() WHERE LOWER(email) = $1`, [normalizedEmail]).catch(() => {});
      } else {
        const fetchRes = await query(`SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1`, [normalizedEmail]);
        userRecord = rowToAuthUser(fetchRes.rows[0]);
      }
    } catch (err: any) {
      logger.warn(`[AuthService] verifyAdminOtp DB upsert fallback: ${err.message}`);
      userRecord = {
        id: normalizedEmail.startsWith('dharun') ? '00000000-0000-0000-0000-000000000001' : '00000000-0000-0000-0000-000000000002',
        firebaseUid: 'admin_' + normalizedEmail.split('@')[0],
        email: normalizedEmail,
        fullName: 'Platform Administrator',
        phone: null,
        role: UserRole.ADMIN,
        isVerified: true,
        avatarUrl: null,
        categorySelectionCompleted: true,
        createdAt: new Date(),
      };
    }

    // 4. Build JWT Tokens
    const tokens = await buildTokens(userRecord);

    logger.info(`[AuthService] Super Admin ${normalizedEmail} authenticated successfully via OTP`);

    return {
      user: userRecord,
      tokens,
    };
  }

  // ─── Independent Organization Web Portal Authentication ───────────────────

  /**
   * Authenticates an organization administrator directly from org.knotnex.com
   * using Organization ID / Slug / Registered Email + Password.
   */
  static async orgWebLogin(params: {
    identifier: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthResponse & { organization: any; access?: any }> {
    const identifier = params.identifier.trim();
    const isEmail = identifier.includes('@');
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);

    let dbUser: any = null;
    let resolvedOrgByIdentifier: any = null;

    if (isEmail) {
      const res = await query(
        `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned, password_hash, category_selection_completed, created_at
         FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [identifier]
      );
      if (res.rowCount && res.rowCount > 0) dbUser = res.rows[0];
    } else if (isUuid) {
      // Try resolving as Organization ID first, then User ID
      const orgLookup = await query(`SELECT * FROM organizations WHERE id = $1 LIMIT 1`, [identifier]);
      if (orgLookup.rowCount && orgLookup.rowCount > 0) {
        resolvedOrgByIdentifier = orgLookup.rows[0];
        if (resolvedOrgByIdentifier.owner_id) {
          const res = await query(
            `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned, password_hash, category_selection_completed, created_at
             FROM users WHERE id = $1 LIMIT 1`,
            [resolvedOrgByIdentifier.owner_id]
          );
          if (res.rowCount && res.rowCount > 0) dbUser = res.rows[0];
        }
      }
      if (!dbUser) {
        const res = await query(
          `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned, password_hash, category_selection_completed, created_at
           FROM users WHERE id = $1 LIMIT 1`,
          [identifier]
        );
        if (res.rowCount && res.rowCount > 0) dbUser = res.rows[0];
      }
    } else {
      // Try Organization slug or Contact Email
      const orgLookup = await query(
        `SELECT * FROM organizations WHERE LOWER(slug) = LOWER($1) OR LOWER(contact_email) = LOWER($1) LIMIT 1`,
        [identifier]
      );
      if (orgLookup.rowCount && orgLookup.rowCount > 0) {
        resolvedOrgByIdentifier = orgLookup.rows[0];
        if (resolvedOrgByIdentifier.owner_id) {
          const res = await query(
            `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned, password_hash, category_selection_completed, created_at
             FROM users WHERE id = $1 LIMIT 1`,
            [resolvedOrgByIdentifier.owner_id]
          );
          if (res.rowCount && res.rowCount > 0) dbUser = res.rows[0];
        }
      }
      if (!dbUser) {
        const res = await query(
          `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned, password_hash, category_selection_completed, created_at
           FROM users WHERE LOWER(username) = LOWER($1) OR phone = $1 LIMIT 1`,
          [identifier]
        );
        if (res.rowCount && res.rowCount > 0) dbUser = res.rows[0];
      }
    }

    if (!dbUser) {
      // Dummy compare to prevent user enumeration via timing
      await bcrypt.compare(params.password, '$2b$10$e8Za3sP0Fk9sLdKmQ1O2U.2Z8vFm2Xl4y6H8j1K3m5n7o9P1Q3S5u');
      await AuthService.logOrgAuthAudit(null, 'ORG_WEB_LOGIN_FAILED', {
        identifier,
        reason: 'ACCOUNT_NOT_FOUND',
        ipAddress: params.ipAddress,
      });
      throw new AuthError('Invalid Organization ID/email or password.', 401, 'INVALID_CREDENTIALS');
    }

    if (dbUser.is_banned) {
      await AuthService.logOrgAuthAudit(dbUser.id, 'ORG_WEB_LOGIN_BLOCKED', {
        reason: 'ACCOUNT_BANNED',
        ipAddress: params.ipAddress,
      });
      throw new AuthError('Your organization account has been suspended. Please contact support.', 403, 'ACCOUNT_BANNED');
    }

    if (!dbUser.password_hash) {
      throw new AuthError(
        'No password is set for this account. Please use Forgot Password to create a password.',
        400,
        'NO_PASSWORD_SET'
      );
    }

    const passwordMatches = await bcrypt.compare(params.password, dbUser.password_hash);
    if (!passwordMatches) {
      await AuthService.logOrgAuthAudit(dbUser.id, 'ORG_WEB_LOGIN_FAILED', {
        reason: 'INVALID_PASSWORD',
        ipAddress: params.ipAddress,
      });
      throw new AuthError('Invalid Organization ID/email or password.', 401, 'INVALID_CREDENTIALS');
    }

    const user = rowToAuthUser(dbUser);
    const organization = await AuthService.verifyOrganizationAccessForUser(user.id, user.role, resolvedOrgByIdentifier);
    const tokens = await buildTokens(user);
    const access = await CategoryService.resolveEffectiveAccess({
      id: user.id,
      role: user.role,
      orgId: organization?.id,
      isVerified: user.isVerified,
    }).catch(() => null);

    AuthService.registerLoginDevice(user.id, {
      ipAddress: params.ipAddress,
      browser: params.userAgent,
      deviceType: 'web',
    }).catch(() => {});

    await AuthService.logOrgAuthAudit(user.id, 'ORG_WEB_LOGIN_SUCCESS', {
      orgId: organization.id,
      ipAddress: params.ipAddress,
    });

    logger.info(`[AuthService] Organization web login succeeded: ${user.email} (org: ${organization.id})`);
    return { user, tokens, organization, access };
  }

  /**
   * Validates an active authenticated organization web session and returns fresh user + organization data.
   */
  static async getOrgWebSession(userId: string): Promise<{ user: AuthUser; organization: any; access?: any }> {
    const res = await query(
      `SELECT id, firebase_uid, email, full_name, phone, role, avatar_url, is_verified, is_banned, category_selection_completed, created_at
       FROM users WHERE id = $1 LIMIT 1`,
      [userId]
    );

    if (!res.rowCount || res.rowCount === 0) {
      throw new AuthError('Session user not found.', 401, 'UNAUTHORIZED');
    }

    const dbUser = res.rows[0];
    if (dbUser.is_banned) {
      throw new AuthError('Your organization account has been suspended.', 403, 'ACCOUNT_BANNED');
    }

    const user = rowToAuthUser(dbUser);
    const organization = await AuthService.verifyOrganizationAccessForUser(user.id, user.role);
    const access = await CategoryService.resolveEffectiveAccess({
      id: user.id,
      role: user.role,
      orgId: organization?.id,
      isVerified: user.isVerified,
    }).catch(() => null);

    return { user, organization, access };
  }

  /**
   * Verifies that the user has an approved organization administrator role and active organization record.
   */
  static async verifyOrganizationAccessForUser(
    userId: string,
    role: string,
    preferredOrg?: any
  ): Promise<any> {
    let organization = preferredOrg || null;

    if (!organization) {
      const orgRes = await query(
        `SELECT * FROM organizations
         WHERE owner_id = $1
            OR id IN (SELECT org_id FROM org_team_members WHERE user_id = $1)
         ORDER BY is_verified DESC, created_at DESC
         LIMIT 1`,
        [userId]
      );
      if (orgRes.rowCount && orgRes.rowCount > 0) {
        organization = orgRes.rows[0];
      }
    }

    // Check verification request status (for pending/rejected messaging)
    let latestVerif: any = null;
    try {
      const verifRes = await query(
        `SELECT status, rejection_reason, organization_name
         FROM organization_verification_requests
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId]
      );
      if (verifRes.rowCount && verifRes.rowCount > 0) {
        latestVerif = verifRes.rows[0];
      }
    } catch (_) {}

    const normalizedRole = (role || '').toLowerCase();
    const isOrgOrAdminRole = normalizedRole === 'organization' || normalizedRole === 'admin';

    if (!organization) {
      if (latestVerif?.status === 'REJECTED') {
        throw new AuthError(
          `Your organization application was not approved: ${latestVerif.rejection_reason || 'Please contact support.'}`,
          403,
          'ORG_REJECTED'
        );
      }
      if (latestVerif?.status === 'PENDING') {
        throw new AuthError(
          'Your organization account is currently pending admin approval. You will be notified once verified.',
          403,
          'ORG_PENDING_APPROVAL'
        );
      }
      throw new AuthError(
        'Access denied: No organization profile is associated with this account.',
        403,
        'ORG_NOT_FOUND'
      );
    }

    if (!isOrgOrAdminRole) {
      // Check if user is an owner or admin team member of this organization
      const isOwner = organization.owner_id === userId;
      let isTeamAdmin = false;
      if (!isOwner) {
        try {
          const memberRes = await query(
            `SELECT role FROM org_team_members WHERE org_id = $1 AND user_id = $2 LIMIT 1`,
            [organization.id, userId]
          );
          if (memberRes.rowCount && memberRes.rowCount > 0) {
            const memberRole = (memberRes.rows[0].role || '').toLowerCase();
            isTeamAdmin = memberRole === 'owner' || memberRole === 'admin';
          }
        } catch (_) {}
      }
      if (!isOwner && !isTeamAdmin) {
        throw new AuthError(
          'Access denied: Organization administrator permissions are required.',
          403,
          'FORBIDDEN_ROLE'
        );
      }
    }

    if (organization.is_verified === false && normalizedRole !== 'admin') {
      if (latestVerif?.status === 'REJECTED') {
        throw new AuthError(
          `Your organization account was not approved: ${latestVerif.rejection_reason || 'Please contact support.'}`,
          403,
          'ORG_REJECTED'
        );
      }
      throw new AuthError(
        'Your organization account is awaiting admin approval. Access will unlock once verified.',
        403,
        'ORG_PENDING_APPROVAL'
      );
    }

    return organization;
  }

  /**
   * Records security audit log entries for organization portal authentication events.
   */
  static async logOrgAuthAudit(userId: string | null, action: string, details: Record<string, any> = {}) {
    try {
      await query(
        `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, 'organization_auth', $3, $4)`,
        [userId, action, details.orgId || null, JSON.stringify(details)]
      );
    } catch (_) {
      // Non-fatal if audit_logs schema differs
    }
  }

}
