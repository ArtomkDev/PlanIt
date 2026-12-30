import RootApp from './src/Root';
import { AppErrorBoundary } from './src/components/ErrorBoundary';

export default function App() {
  return <AppErrorBoundary><RootApp /></AppErrorBoundary>;
}