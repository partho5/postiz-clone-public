// Token auth: checking the credentials of a sign-in grant (Google ID token) and saying whom they prove.
import { Injectable, Logger } from '@nestjs/common';
import { Provider, User } from '@prisma/client';
import { google } from 'googleapis';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { InvalidGrantException } from '@gitroom/backend/services/auth/tokens/token.exceptions';

// What a checked Google ID token proves, one of the two: the user of that Google account, or else the address
// Google verified, with the names it shared.
export interface GoogleIdentity {
  user?: User;
  verified?: { email: string; name?: string; lastName?: string };
}

// Turns the credentials of a sign-in grant into the user, or the verified address, they prove.
@Injectable()
export class TokenGrantsService {
  private readonly _logger = new Logger(TokenGrantsService.name);
  private readonly _google = new google.auth.OAuth2();

  // Receives the users service the grants look accounts up in.
  constructor(private _usersService: UsersService) {}

  // The website's Google sign-in rule for an ID token signed for this app: the activated user of that Google
  // account, else the address Google verified, which signs in as an email code for it would. INVALID_GRANT for
  // a bad token or one with no verified address.
  async googleIdToken(idToken: string): Promise<GoogleIdentity> {
    const audience = process.env.YOUTUBE_CLIENT_ID;
    if (!audience) {
      throw new Error('Google sign-in is not configured: YOUTUBE_CLIENT_ID');
    }
    const claims = await this.googleClaims(idToken, audience);
    if (!claims?.email_verified) {
      throw new InvalidGrantException();
    }
    const user = claims.sub
      ? await this._usersService.getUserByProvider(claims.sub, Provider.GOOGLE)
      : null;
    if (user?.activated) {
      return { user };
    }
    if (!claims.email) {
      throw new InvalidGrantException();
    }
    return {
      verified: {
        email: claims.email,
        name: claims.given_name || claims.name,
        lastName: claims.family_name,
      },
    };
  }

  // The claims of an ID token Google signed for this app; none for a token the check refuses.
  private async googleClaims(idToken: string, audience: string) {
    try {
      const ticket = await this._google.verifyIdToken({ idToken, audience });
      return ticket.getPayload();
    } catch (err: any) {
      this._logger.warn(`google id token refused: ${err?.message}`);
      return undefined;
    }
  }
}
