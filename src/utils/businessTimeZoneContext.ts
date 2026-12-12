import { createContext, useContext } from 'react';
import { DEFAULT_BUSINESS_TIME_ZONE } from './businessDate';

// Scoped to one workspace tree. Never share a mutable zone between users or tabs.
export const BusinessTimeZoneContext = createContext<string>(DEFAULT_BUSINESS_TIME_ZONE);
export function useBusinessTimeZone() {
  return useContext(BusinessTimeZoneContext);
}
