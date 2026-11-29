import { z } from 'zod'

export type SignaturePoint = [number, number]
export type Signature = SignaturePoint[][]

// Coordinates use the signing pad's 1000 × 400 viewBox.
export const maxSignaturePoints = 8192
export const hasInk = (strokes: Signature) =>
  strokes.some((stroke) =>
    stroke.some(([x, y]) => x !== stroke[0][0] || y !== stroke[0][1]),
  )
const point = z.tuple([z.int().min(0).max(1000), z.int().min(0).max(400)])
export const signatureSchema = z
  .array(z.array(point).min(1))
  .max(256)
  .refine(
    (strokes) =>
      strokes.reduce((count, stroke) => count + stroke.length, 0) <=
        maxSignaturePoints && hasInk(strokes),
  )
