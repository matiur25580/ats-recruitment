import mongoose, { Document, Schema } from 'mongoose';

export interface IAuditLog extends Document {
  eventId?: string;
  actor: mongoose.Types.ObjectId;
  action: string;
  entityType: string;
  entityId: mongoose.Types.ObjectId;
  metadata: Record<string, unknown>;
  requestId?: string;
  createdAt: Date;
}

const auditLogSchema = new Schema<IAuditLog>({
  eventId: { type: String, maxlength: 36, immutable: true },
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  action: { type: String, required: true, maxlength: 100, index: true },
  entityType: { type: String, required: true, maxlength: 60, index: true },
  entityId: { type: Schema.Types.ObjectId, required: true, index: true },
  metadata: { type: Schema.Types.Mixed, default: {} },
  requestId: { type: String, maxlength: 80, index: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw' });

auditLogSchema.index({ eventId: 1 }, { unique: true, sparse: true });
auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });

// Audit events are append-only through the application model. Corrections must be new events.
auditLogSchema.pre('save', function () {
  if (!this.isNew) throw new Error('Audit log records are append-only');
});
auditLogSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete'],
  function () {
    throw new Error('Audit log records are append-only');
  },
);

export default mongoose.model<IAuditLog>('AuditLog', auditLogSchema);
