import useWindowClass from './useWindowClass';
import { getNavigationPlacement } from '../navigation/navigationMetrics';
import { useScheduleLayout } from '../context/ScheduleProvider';

export default function useNavigationPlacement() {
  const { windowClass, supportsWideLayout } = useWindowClass();
  const { sidebarPreference } = useScheduleLayout();
  return getNavigationPlacement(windowClass, supportsWideLayout, sidebarPreference);
}
