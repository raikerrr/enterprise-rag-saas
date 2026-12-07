import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IUser extends Document {
  email: string;
  passwordHash: string;
  name: string;
  orgId: Types.ObjectId;
  role: 'owner' | 'admin' | 'member';
}

const userSchema = new Schema<IUser>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    role: { type: String, enum: ['owner', 'admin', 'member'], default: 'owner' },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>('User', userSchema);
