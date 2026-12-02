import mongoose, { Document, Schema } from 'mongoose';

export interface IAuditCheckpoint extends Document {
  rangeStart: Date;
  rangeEnd: Date;
  eventCount: number;
  digest: string;
  signature: string;
  algorithm: 'HMAC-SHA256';
  version: number;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
}

const auditCheckpointSchema = new Schema<IAuditCheckpoint>({
  rangeStart: { type: Date, required: true, immutable: true },
  rangeEnd: { type: Date, required: true, immutable: true },
  eventCount: { type: Number, required: true, min: 0, immutable: true },
  digest: { type: String, required: true, match: /^[a-f0-9]{64}$/, immutable: true },
  signature: { type: String, required: true, match: /^[a-f0-9]{64}$/, immutable: true },
  algorithm: { type: String, enum: ['HMAC-SHA256'], required: true, immutable: true },
  version: { type: Number, required: true, default: 1, immutable: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw' });

auditCheckpointSchema.index({ rangeStart: 1, rangeEnd: 1 });
auditCheckpointSchema.index({ createdAt: -1 });

auditCheckpointSchema.pre('save', function () {
  if (!this.isNew) throw new Error('Audit checkpoints are append-only');
});
auditCheckpointSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete'],
  function () {
    throw new Error('Audit checkpoints are append-only');
  },
);

export default mongoose.model<IAuditCheckpoint>('AuditCheckpoint', auditCheckpointSchema);
