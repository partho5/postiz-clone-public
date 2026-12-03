// AI video editing (ai.video-editing), flow v2: the server-wide cache of the pictures the pick call chose (guide Q9 a). A row belongs to no workspace and
// holds no customer data: IconScout ids, names and urls, a clip's length and the art numbers the phone measured.
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { PictureAsset } from '@gitroom/nestjs-libraries/ai-video-edit/v2/pictures/ai.edit.pictures';

@Injectable()
export class AiEditPictureCacheRepository {
  // Receives the Prisma repository of the cache rows.
  constructor(private _cache: PrismaRepository<'aiEditPictureCache'>) {}

  // The rows of these keys: {key: asset}, with null for a visual no result fitted. A key with no row is absent.
  async find(keys: string[]): Promise<{ [key: string]: PictureAsset | null }> {
    if (!keys.length) {
      return {};
    }
    const rows = await this._cache.model.aiEditPictureCache.findMany({ where: { key: { in: keys } } });
    return Object.fromEntries(rows.map((row) => [row.key, (row.asset as unknown as PictureAsset | null) ?? null]));
  }

  // Stores the first rows of a key; a row that exists (another edit stored it first, or an earlier seed) is left as it is.
  async addMissing(rows: { [key: string]: PictureAsset | null }) {
    const data = Object.entries(rows).map(([key, asset]) => ({ key, asset: asset === null ? Prisma.DbNull : (asset as unknown as Prisma.InputJsonValue) }));
    if (data.length) {
      await this._cache.model.aiEditPictureCache.createMany({ data, skipDuplicates: true });
    }
  }

  // Replaces the asset of a key (the clip's length or the art the phone measured came in).
  async setAsset(key: string, asset: PictureAsset) {
    await this._cache.model.aiEditPictureCache.upsert({
      where: { key },
      create: { key, asset: asset as unknown as Prisma.InputJsonValue },
      update: { asset: asset as unknown as Prisma.InputJsonValue },
    });
  }
}
