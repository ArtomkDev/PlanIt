import { createContext, useContext } from 'react';
import { getTimeFormat } from '../utils/timeFormat.js';

export const TimeFormatContext = createContext(getTimeFormat());
export const useTimeFormat = () => useContext(TimeFormatContext);
