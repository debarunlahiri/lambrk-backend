import { isEncrypted, MAX_ENCRYPTED_LENGTH } from '../../../utils/e2ee';
import { MAX_LENGTH } from '../constants';
import { fail } from '../http';

export function checkLength(content: string, encrypted: boolean) {
  if (encrypted && !isEncrypted(content))
    throw fail(409, 'This chat is encrypted. Please update the app to send messages here');
  const max = isEncrypted(content) ? MAX_ENCRYPTED_LENGTH : MAX_LENGTH;
  if (content.length > max) throw fail(400, `Messages can be up to ${MAX_LENGTH} characters`);
}
