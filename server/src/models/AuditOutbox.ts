import mongoose, { Document, Schema } from 'mongoose';

export type AuditOutboxStatus = 'pending' | 'processing' | 'delivered' | 'dead';

export interface IAuditOutbox extends Document {
  eventId: string;
  actor: mongoose.Types.ObjectId;
  action: string;
  entityType: string;
  entityId: mongoose.Types.ObjectId;
  metadata: Record<string, unknown>;
  requestId?: string;
  status: AuditOutboxStatus;
  attempts: number;
  nextAttemptAt: Date;
  lockedAt?: Date;
  lockedBy?: string;
  deliveredAt?: Date;
  lastErrorCode?: string;
  createdAt: Date;
  updatedAt: Date;
}

const auditOutboxSchema = new Schema<IAuditOutbox>({
  eventId: { type: String, required: true, unique: true, immutable: true, maxlength: 36 },
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  action: { type: String, required: true, maxlength: 100, immutable: true },
  entityType: { type: String, required: true, maxlength: 60, immutable: true },
  entityId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  metadata: { type: Schema.Types.Mixed, default: {}, immutable: true },
  requestId: { type: String, maxlength: 80, immutable: true },
  status: { type: String, enum: ['pending', 'processing', 'delivered', 'dead'], default: 'pending', required: true },
  attempts: { type: Number, default: 0, min: 0, required: true },
  nextAttemptAt: { type: Date, default: Date.now, required: true },
  lockedAt: Date,
  lockedBy: String,
  deliveredAt: Date,
  lastErrorCode: { type: String, maxlength: 80 },
}, { timestamps: true, strict: 'throw' });

auditOutboxSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 });
auditOutboxSchema.index({ status: 1, lockedAt: 1 });
auditOutboxSchema.index({ deliveredAt: 1 });

export default mongoose.model<IAuditOutbox>('AuditOutbox', auditOutboxSchema);
