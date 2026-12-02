import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { parse as parseCookies } from 'cookie';
import { Server, Socket } from 'socket.io';
import { SESSION_COOKIE } from '../config';
import { AccessService } from '../common/access.service';
import { AuthUser } from '../common/auth-user';
import { SessionService } from '../auth/session.service';

/**
 * Pushes "something changed" signals; clients re-fetch through the authorised REST API,
 * so no data is ever sent over the socket that the REST layer would not also allow.
 */
@WebSocketGateway({ path: '/socket.io', cors: false })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);
  @WebSocketServer() server!: Server;

  constructor(
    private readonly sessions: SessionService,
    private readonly access: AccessService,
  ) {}

  async handleConnection(socket: Socket) {
    const token = parseCookies(socket.handshake.headers.cookie ?? '')[SESSION_COOKIE];
    const user = token ? await this.sessions.validate(token) : null;
    if (!user) {
      socket.disconnect(true);
      return;
    }
    socket.data.user = user;
    await socket.join(`user:${user.id}`);
  }

  @SubscribeMessage('project:join')
  async joinProject(@ConnectedSocket() socket: Socket, @MessageBody() projectId: unknown) {
    const user = socket.data.user as AuthUser | undefined;
    if (!user || typeof projectId !== 'string') return { ok: false };
    try {
      await this.access.project(user, projectId);
    } catch {
      return { ok: false };
    }
    for (const room of socket.rooms) if (room.startsWith('project:')) await socket.leave(room);
    await socket.join(`project:${projectId}`);
    return { ok: true };
  }

  @SubscribeMessage('project:leave')
  async leaveProject(@ConnectedSocket() socket: Socket) {
    for (const room of socket.rooms) if (room.startsWith('project:')) await socket.leave(room);
  }

  toUser(userId: string, event: string, payload: unknown = {}) {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }

  toProject(projectId: string, event: string, payload: unknown = {}) {
    this.server?.to(`project:${projectId}`).emit(event, payload);
  }

  boardChanged(projectId: string) {
    this.toProject(projectId, 'board:changed', { projectId });
  }

  /** Called when someone loses access, so they stop receiving that project's events immediately. */
  revokeProject(userId: string, projectId: string) {
    this.server?.in(`user:${userId}`).socketsLeave(`project:${projectId}`);
    this.toUser(userId, 'access:changed', { projectId });
    this.logger.log(`Revoked realtime access to ${projectId} for ${userId}`);
  }
}
