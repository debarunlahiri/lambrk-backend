import { isEncrypted, MAX_ENCRYPTED_LENGTH } from '../../utils/e2ee';
import { fail } from './http';

export const coordinates = (body: any) => {
  const latitude = Number(body?.latitude);
  const longitude = Number(body?.longitude);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    throw fail(400, 'That location is not valid');
  }
  return { latitude, longitude };
};

/** How fast the sender is moving, in metres a second; null when not said or not believable. */
export const speedOf = (value: unknown): number | null => {
  const speed = typeof value === 'number' ? value : NaN;
  return speed >= 0 && speed <= 500 ? speed : null;
};

/** A place inside an encrypted message. */
export const sealedSpot = (body: any): string => {
  const content = typeof body?.content === 'string' ? body.content : '';
  if (!isEncrypted(content) || content.length > MAX_ENCRYPTED_LENGTH) {
    throw fail(409, 'This chat is encrypted. Please update the app to share your location here');
  }
  return content;
};
