import { plumage } from './plumage';

/** Icon and feather of an activity (a play, a like, a playlist change). */
export function activityStyle(type?: string): { icon: string; color: string } {
  switch (type) {
    case 'listen':
    case 'scrobble':
      return { icon: 'musical-notes', color: plumage.green };
    case 'playlist':
    case 'add':
      return { icon: 'list', color: plumage.blue };
    case 'like':
    case 'star':
    case 'favorite':
      return { icon: 'heart', color: plumage.red };
    default:
      return { icon: 'sparkles', color: plumage.yellow };
  }
}
