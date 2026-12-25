import mongoose, { Schema, Document } from 'mongoose';

export interface ICategory extends Document {
  name: string;
  color: string;
  icon: string;
  description?: string;
  isDefault: boolean;
  isActive: boolean;
  createdBy?: mongoose.Types.ObjectId | null;
}

const CategorySchema: Schema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    color: { type: String, required: true },
    icon: { type: String, required: true },
    description: { type: String },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

CategorySchema.index(
  { name: 1, createdBy: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } }
);

export const Category = mongoose.model<ICategory>('Category', CategorySchema);
export default Category;
