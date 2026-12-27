import mongoose, { Schema, Document } from 'mongoose';

export type NotificationType =
  | 'emi_due'
  | 'rent_due'
  | 'bill_due'
  | 'budget_warning'
  | 'budget_exceeded'
  | 'borrow_reminder'
  | 'savings_goal'
  | 'system';

export interface INotification extends Document {
  type: NotificationType;
  title: string;
  message: string;
  date: string; // YYYY-MM-DD
  isRead: boolean;
  dedupeKey?: string;
  data?: Record<string, unknown>;
  createdBy: mongoose.Types.ObjectId;
}

const NotificationSchema: Schema = new Schema(
  {
    type: {
      type: String,
      enum: [
        'emi_due',
        'rent_due',
        'bill_due',
        'budget_warning',
        'budget_exceeded',
        'borrow_reminder',
        'savings_goal',
        'system',
      ],
      required: true,
    },
    title: { type: String, required: true },
    message: { type: String, required: true },
    date: { type: String, required: true },
    isRead: { type: Boolean, default: false },
    dedupeKey: { type: String, trim: true },
    data: { type: Schema.Types.Mixed },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

NotificationSchema.index({ createdBy: 1, dedupeKey: 1 });

export const Notification = mongoose.model<INotification>('Notification', NotificationSchema);
export default Notification;
