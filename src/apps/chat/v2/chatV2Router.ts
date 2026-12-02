import { Router } from 'express';
import { ChatV2Controller } from './chatV2Controller';

export const chatV2ViewRouter = Router();
chatV2ViewRouter.get('/', ChatV2Controller.renderPage);

export const chatV2ApiRouter = Router();
chatV2ApiRouter.get('/rooms', ChatV2Controller.getRooms);
chatV2ApiRouter.post('/rooms', ChatV2Controller.createRoom);
chatV2ApiRouter.post('/rooms/:roomId/join', ChatV2Controller.joinRoom);
chatV2ApiRouter.get('/rooms/:roomId/messages', ChatV2Controller.getMessages);
chatV2ApiRouter.post('/rooms/:roomId/leave', ChatV2Controller.leaveRoom);