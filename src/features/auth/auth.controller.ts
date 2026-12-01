import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { ApiResponse } from '../../utils/response.util';
import { logger } from '../../config/logger';
import { config } from '../../config';

const parseCookie = (cookieHeader: string | undefined, name: string): string | null => {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
};

const getCookieOptions = (maxAgeMs: number) => ({
  httpOnly: true,
  secure: config.isProduction,
  sameSite: (config.isProduction ? 'none' : 'lax') as 'none' | 'lax',
  path: '/api',
  maxAge: maxAgeMs,
});

const setOrgAuthCookies = (
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
  rememberMe: boolean = true
) => {
  res.cookie('knotnex_org_access', tokens.accessToken, getCookieOptions(60 * 60 * 1000));
  const refreshMaxAge = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  res.cookie('knotnex_org_refresh', tokens.refreshToken, getCookieOptions(refreshMaxAge));
};

const clearOrgAuthCookies = (res: Response) => {
  const clearOpts = {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: (config.isProduction ? 'none' : 'lax') as 'none' | 'lax',
    path: '/api',
  };
  res.clearCookie('knotnex_org_access', clearOpts);
  res.clearCookie('knotnex_org_refresh', clearOpts);
};

export class AuthController {

  // POST /auth/initiate-signup
  static async initiateSignup(req: Request, res: Response) {
    try {
      const result = await AuthService.initiateSignup(req.body);
      return ApiResponse.success(res, result, result.message);
    } catch (error: any) {
      logger.warn('[AuthController] initiateSignup error', { error: error.message });
      const status = error.statusCode || 400;
      const code = error.code || 'SIGNUP_INITIATE_FAILED';
      return ApiResponse.error(res, error.message, status, code);
    }
  }

  // POST /auth/verify-signup-otp
  static async verifySignupOtp(req: Request, res: Response) {
    try {
      const { email, otp } = req.body;
      const result = await AuthService.verifySignupOtp(email, otp);
      return ApiResponse.success(res, result, result.message);
    } catch (error: any) {
      logger.warn('[AuthController] verifySignupOtp error', { error: error.message });
      const status = error.statusCode || 400;
      const code = error.code || 'OTP_VERIFICATION_FAILED';
      return ApiResponse.error(res, error.message, status, code);
    }
  }

  // POST /auth/complete-signup
  static async completeSignup(req: Request, res: Response) {
    try {
      const { registrationToken, firebaseIdToken, password, fullName, full_name, phone } = req.body;
      const result = await AuthService.completeSignup(
        registrationToken,
        firebaseIdToken,
        password,
        fullName || full_name,
        phone
      );
      return ApiResponse.created(res, result, 'Account created successfully. Welcome to Knotnex!');
    } catch (error: any) {
      logger.warn('[AuthController] completeSignup error', { error: error.message });
      const status = error.statusCode || 400;
      const code = error.code || 'SIGNUP_FAILED';
      return ApiResponse.error(res, error.message, status, code);
    }
  }

  // POST /auth/signin & POST /auth/login
  static async signin(req: Request, res: Response) {
    try {
      const { firebaseIdToken, email, password, requiredRole } = req.body;
      const ipAddress = req.ip || req.headers['x-forwarded-for']?.toString() || '';
      const userAgent = req.headers['user-agent'] || '';

      const result = await AuthService.signin({ firebaseIdToken, email, password, requiredRole });

      // Register device info asynchronously (non-blocking)
      if (result.user.id) {
        AuthService.registerLoginDevice(result.user.id, {
          ipAddress,
          browser: userAgent,
          deviceType: 'mobile',
        }).catch(() => {});
      }

      return ApiResponse.success(res, result, 'Signed in successfully.');
    } catch (error: any) {
      logger.warn('[AuthController] signin error', { error: error.message });
      const status = error.statusCode || 401;
      const code = error.code || 'SIGNIN_FAILED';
      return ApiResponse.error(res, error.message, status, code);
    }
  }

  // POST /auth/signup & POST /auth/register
  static async directSignup(req: Request, res: Response) {
    try {
      const { email, password, fullName, full_name, phone, role } = req.body;
      const result = await AuthService.directSignup({
        email,
        password,
        fullName: fullName || full_name,
        phone,
        role,
      });
      return ApiResponse.created(res, result, 'Account created successfully.');
    } catch (error: any) {
      logger.warn('[AuthController] directSignup error', { error: error.message });
      const status = error.message?.includes('already exists') ? 409 : 400;
      return ApiResponse.error(res, error.message, status, status === 409 ? 'USER_ALREADY_EXISTS' : 'SIGNUP_FAILED');
    }
  }

  // POST /auth/refresh
  static async refreshTokens(req: Request, res: Response) {
    try {
      const { refreshToken } = req.body;
      const result = await AuthService.refreshTokens(refreshToken);
      return ApiResponse.success(res, result, 'Tokens refreshed successfully.');
    } catch (error: any) {
      logger.warn('[AuthController] refreshTokens error', { error: error.message });
      return ApiResponse.error(res, error.message, 401, 'TOKEN_REFRESH_FAILED');
    }
  }

  // POST /auth/logout
  static async logout(req: Request, res: Response) {
    try {
      const { refreshToken } = req.body;
      await AuthService.logout(refreshToken);
      return ApiResponse.success(res, { loggedOut: true }, 'Logged out successfully.');
    } catch (error: any) {
      // Even if logout fails, respond with success (idempotent)
      return ApiResponse.success(res, { loggedOut: true }, 'Logged out successfully.');
    }
  }

  // POST /auth/forgot-password
  static async forgotPassword(req: Request, res: Response) {
    try {
      const { email } = req.body;
      const result = await AuthService.forgotPassword(email);
      return ApiResponse.success(res, result, result.message);
    } catch (error: any) {
      logger.warn('[AuthController] forgotPassword error', { error: error.message });
      const status = error.statusCode || 400;
      const code = error.code || 'FORGOT_PASSWORD_FAILED';
      return ApiResponse.error(res, error.message, status, code);
    }
  }

  // POST /auth/verify-forgot-otp
  static async verifyForgotOtp(req: Request, res: Response) {
    try {
      const { email, otp } = req.body;
      const result = await AuthService.verifyForgotOtp(email, otp);
      return ApiResponse.success(res, result, result.message);
    } catch (error: any) {
      logger.warn('[AuthController] verifyForgotOtp error', { error: error.message });
      const status = error.statusCode || 400;
      const code = error.code || 'OTP_VERIFICATION_FAILED';
      return ApiResponse.error(res, error.message, status, code);
    }
  }

  // POST /auth/reset-password
  static async resetPassword(req: Request, res: Response) {
    try {
      const { resetToken, newPassword } = req.body;
      const result = await AuthService.resetPassword(resetToken, newPassword);
      return ApiResponse.success(res, result, result.message);
    } catch (error: any) {
      logger.warn('[AuthController] resetPassword error', { error: error.message });
      const status = error.statusCode || 400;
      const code = error.code || 'PASSWORD_RESET_FAILED';
      return ApiResponse.error(res, error.message, status, code);
    }
  }

  // GET /auth/me
  static async getMe(req: Request, res: Response) {
    try {
      const userId = (req as any).user?.id;
      const user = await AuthService.getMe(userId);
      return ApiResponse.success(res, { user }, 'User profile fetched.');
    } catch (error: any) {
      return ApiResponse.error(res, error.message, 404, 'USER_NOT_FOUND');
    }
  }

  // POST /auth/org/login — Independent Organization Web Portal Login
  static async orgWebLogin(req: Request, res: Response) {
    try {
      const identifier = (req.body.identifier || req.body.email || '').trim();
      const { password, rememberMe = true } = req.body;
      const ipAddress = req.ip || req.headers['x-forwarded-for']?.toString() || '';
      const userAgent = req.headers['user-agent'] || '';

      const result = await AuthService.orgWebLogin({
        identifier,
        password,
        ipAddress,
        userAgent,
      });

      setOrgAuthCookies(res, result.tokens, Boolean(rememberMe));
      return ApiResponse.success(res, result, 'Organization signed in successfully.');
    } catch (error: any) {
      logger.warn('[AuthController] orgWebLogin error', { error: error.message });
      const status = error.statusCode || 401;
      const code = error.code || 'ORG_LOGIN_FAILED';
      return ApiResponse.error(res, error.message, status, code);
    }
  }

  // GET /auth/org/session — Validate current independent web session
  static async orgWebSession(req: Request, res: Response) {
    try {
      const userId = (req as any).user?.id;
      if (!userId) {
        return ApiResponse.error(res, 'Authentication required', 401, 'UNAUTHORIZED');
      }
      const result = await AuthService.getOrgWebSession(userId);
      return ApiResponse.success(res, result, 'Organization session verified.');
    } catch (error: any) {
      logger.warn('[AuthController] orgWebSession error', { error: error.message });
      const status = error.statusCode || 401;
      return ApiResponse.error(res, error.message, status, error.code || 'ORG_SESSION_INVALID');
    }
  }

  // POST /auth/org/refresh — Refresh independent web session via HTTP-only cookie or token
  static async orgWebRefresh(req: Request, res: Response) {
    try {
      const refreshToken = parseCookie(req.headers.cookie, 'knotnex_org_refresh') || req.body?.refreshToken;
      if (!refreshToken) {
        clearOrgAuthCookies(res);
        return ApiResponse.error(res, 'Refresh token missing. Please sign in again.', 401, 'REFRESH_TOKEN_MISSING');
      }

      const refreshed = await AuthService.refreshTokens(refreshToken);
      const organization = await AuthService.verifyOrganizationAccessForUser(
        refreshed.user.id,
        refreshed.user.role
      );
      setOrgAuthCookies(res, refreshed.tokens, true);
      return ApiResponse.success(
        res,
        { ...refreshed, organization },
        'Organization session refreshed.'
      );
    } catch (error: any) {
      clearOrgAuthCookies(res);
      logger.warn('[AuthController] orgWebRefresh error', { error: error.message });
      const status = error.statusCode || 401;
      return ApiResponse.error(res, error.message, status, error.code || 'ORG_REFRESH_FAILED');
    }
  }

  // POST /auth/org/logout — Server-side session revocation + HTTP-only cookie clear
  static async orgWebLogout(req: Request, res: Response) {
    try {
      const refreshToken = parseCookie(req.headers.cookie, 'knotnex_org_refresh') || req.body?.refreshToken;
      if (refreshToken) {
        await AuthService.logout(refreshToken).catch(() => {});
      }
      const userId = (req as any).user?.id || null;
      await AuthService.logOrgAuthAudit(userId, 'ORG_WEB_LOGOUT', {
        ipAddress: req.ip || '',
      });
    } finally {
      clearOrgAuthCookies(res);
    }
    return ApiResponse.success(res, { loggedOut: true }, 'Logged out successfully.');
  }

  // POST /auth/admin/send-otp
  static async sendAdminOtp(req: Request, res: Response) {
    try {
      const { email } = req.body;
      const result = await AuthService.requestAdminOtp(email);
      return ApiResponse.success(res, result, result.message);
    } catch (error: any) {
      logger.warn('[AuthController] sendAdminOtp error', { error: error.message, email: req.body?.email });
      const statusCode = error.statusCode || 400;
      return ApiResponse.error(res, error.message, statusCode, error.code || 'ADMIN_OTP_FAILED');
    }
  }

  // POST /auth/admin/verify-otp
  static async verifyAdminOtp(req: Request, res: Response) {
    try {
      const { email, otp } = req.body;
      const result = await AuthService.verifyAdminOtp(email, otp);
      return ApiResponse.success(res, result, 'Super admin authenticated successfully');
    } catch (error: any) {
      logger.warn('[AuthController] verifyAdminOtp error', { error: error.message, email: req.body?.email });
      const statusCode = error.statusCode || 400;
      return ApiResponse.error(res, error.message, statusCode, error.code || 'ADMIN_VERIFY_FAILED');
    }
  }

}
