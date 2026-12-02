import mongoose, { Document, Schema } from 'mongoose';

export interface ISession extends Document {
  user: mongoose.Types.ObjectId;
  tokenVersion: number;
  refreshTokenHash: string;
  usedRefreshTokenHashes: string[];
  userAgent?: string;
  ipAddressHash?: string;
  lastUsedAt: Date;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const sessionSchema = new Schema<ISession>({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  tokenVersion: { type: Number, required: true, default: 0 },
  refreshTokenHash: { type: String, required: true, select: false },
  usedRefreshTokenHashes: { type: [String], default: [], select: false },
  userAgent: { type: String, maxlength: 300 },
  ipAddressHash: { type: String, maxlength: 64, select: false },
  lastUsedAt: { type: Date, required: true, default: Date.now },
  expiresAt: { type: Date, required: true },
  absoluteExpiresAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
}, { timestamps: true });

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ user: 1, revokedAt: 1, lastUsedAt: -1 });

export default mongoose.model<ISession>('Session', sessionSchema);
