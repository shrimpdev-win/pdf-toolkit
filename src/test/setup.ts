// Existing unit tests assert Korean copy; pin the UI language so jsdom's en-US default doesn't flip it.
import { setLocalePref } from '../i18n';

setLocalePref('ko');
