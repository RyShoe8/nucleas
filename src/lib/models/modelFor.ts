import mongoose, { type Model, type Schema } from 'mongoose';

/** The compiled model, reusing the one from an earlier hot reload when there is one. */
export function modelFor<T>(name: string, schema: Schema<T>): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) ?? mongoose.model<T>(name, schema);
}
