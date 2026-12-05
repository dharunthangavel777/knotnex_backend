import { Router } from 'express';
import { SearchController } from '../controllers/search.controller';
import { authenticate, optionalAuthenticate } from '../middleware/auth.middleware';

const router = Router();

router.get('/', optionalAuthenticate, SearchController.universalSearch);
router.get('/discover', optionalAuthenticate, SearchController.discover);
router.get('/trending', optionalAuthenticate, SearchController.trending);
router.get('/suggestions', optionalAuthenticate, SearchController.suggestions);
router.get('/recent', authenticate, SearchController.getRecent);
router.delete('/recent', authenticate, SearchController.clearRecent);

router.get('/users', optionalAuthenticate, SearchController.searchByType('users'));
router.get('/posts', optionalAuthenticate, SearchController.searchByType('posts'));
router.get('/reels', optionalAuthenticate, SearchController.searchByType('reels'));
router.get('/events', optionalAuthenticate, SearchController.searchByType('events'));
router.get('/jobs', optionalAuthenticate, SearchController.searchByType('jobs'));
router.get('/organizations', optionalAuthenticate, SearchController.searchByType('organizations'));
router.get('/campaigns', optionalAuthenticate, SearchController.searchByType('campaigns'));
router.get('/needs', optionalAuthenticate, SearchController.searchByType('needs'));
router.get('/schemes', optionalAuthenticate, SearchController.searchByType('schemes'));
router.get('/resources', optionalAuthenticate, SearchController.searchByType('resources'));

export default router;
