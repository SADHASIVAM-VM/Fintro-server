import mongoose, { Schema, Document } from 'mongoose';
import bcrypt from 'bcryptjs';

export type GenderType = 'male' | 'female' | 'other' | 'prefer_not_to_say';
export type OccupationType = 'salaried' | 'freelancer' | 'business' | 'student' | 'other';

export interface IPushTokenEntry {
  token: string;
  platform?: string;
  deviceName?: string;
  updatedAt?: Date;
}

export interface IUser extends Document {
  name: string;
  email: string;
  password?: string;
  role: 'admin' | 'user';
  avatar: string;
  gender?: GenderType | '';
  phone?: string;
  dateOfBirth?: string;
  occupation?: OccupationType | '';
  monthlyIncome?: number | null;
  city?: string;
  profileCompleted?: boolean;
  pushTokens?: IPushTokenEntry[];
  comparePassword: (enteredPassword: string) => Promise<boolean>;
}

const UserSchema: Schema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, index: true },
    password: { type: String, required: true },
    role: { type: String, enum: ['admin', 'user'], default: 'user' },
    avatar: { type: String, default: '' },
    gender: {
      type: String,
      enum: ['male', 'female', 'other', 'prefer_not_to_say', ''],
      default: '',
    },
    phone: { type: String, trim: true, default: '' },
    dateOfBirth: { type: String, trim: true, default: '' },
    occupation: {
      type: String,
      enum: ['salaried', 'freelancer', 'business', 'student', 'other', ''],
      default: '',
    },
    monthlyIncome: { type: Number, min: 0, default: null },
    city: { type: String, trim: true, default: '' },
    profileCompleted: { type: Boolean, default: false },
    pushTokens: [
      {
        token: { type: String, required: true, trim: true },
        platform: { type: String, trim: true, default: 'android' },
        deviceName: { type: String, trim: true, default: '' },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

// Password hashing hook (Promise-based)
UserSchema.pre('save', async function (this: any) {
  if (!this.isModified('password')) return;

  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Password verification helper method
UserSchema.methods.comparePassword = async function (enteredPassword: string): Promise<boolean> {
  const user = this as any;
  return bcrypt.compare(enteredPassword, user.password);
};

export const User = mongoose.model<IUser>('User', UserSchema);
export default User;
