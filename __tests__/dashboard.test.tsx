import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DashboardScreen from '@/app/(app)/(tabs)/index';
import { setDatabaseForTesting } from '@/lib/db';
import { fetchDashboard } from '@/services/dashboard';
import { saveWorkout } from '@/services/workouts';
import { createTestDatabase } from '../jest/node-sqlite';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('lucide-react-native', () => {
  const icon = () => null;
  return {
    Activity: icon, AlertCircle: icon, ArrowDownRight: icon, ArrowUpRight: icon, BarChart3: icon,
    CalendarDays: icon, ChevronRight: icon, Inbox: icon, Trophy: icon, X: icon,
  };
});
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

test('starts a workout immediately after selecting it in the dashboard picker', async () => {
  setDatabaseForTesting(createTestDatabase());
  await saveWorkout({ name: 'Push Day', entries: [] });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } },
  });
  const screen = await render(
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <DashboardScreen />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );

  await fireEvent.press(await screen.findByRole('button', { name: 'Start workout' }));
  expect(screen.getByRole('header', { name: 'Choose a workout' })).toBeTruthy();
  expect((await fetchDashboard()).activeSession).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Push Day' }));
  await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
  const { activeSession } = await fetchDashboard();
  expect(activeSession?.workoutName).toBe('Push Day');
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/(app)/active', params: { session: activeSession?.id } });
  expect(screen.queryByRole('header', { name: 'Choose a workout' })).toBeNull();
});
