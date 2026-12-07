import mongoose, { Schema, Document } from 'mongoose';

export interface IOrganization extends Document {
  name: string;
  plan: 'free' | 'pro' | 'enterprise';
  createdAt: Date;
}

const orgSchema = new Schema<IOrganization>(
  {
    name: { type: String, required: true, trim: true },
    plan: { type: String, enum: ['free', 'pro', 'enterprise'], default: 'free' },
  },
  { timestamps: true }
);

export const Organization = mongoose.model<IOrganization>('Organization', orgSchema);
