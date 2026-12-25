import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Activity, ArrowDownRight, ArrowUpRight, BarChart3, CalendarDays, ChevronRight, Trophy } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, Card, ErrorBanner, LoadingScreen, PageHeader, PickerModal, Screen, StatTile } from '@/components/ui';
import { colors, fonts, radius } from '@/constants/theme';
import { formatTimeAgo } from '@/lib/format';
import { queryKeys } from '@/lib/query-keys';
import { fetchDashboard } from '@/services/dashboard';
import { errorMessage } from '@/services/shared';
import { startWorkout } from '@/services/workouts';

export default function DashboardScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [routinePickerOpen, setRoutinePickerOpen] = useState(false);
  const startRequested = useRef(false);
  const query = useQuery({ queryKey: queryKeys.dashboard(), queryFn: () => fetchDashboard() });
  const start = useMutation({
    mutationFn: (workoutId: string) => startWorkout(workoutId),
    onSuccess: async (result) => {
      setRoutinePickerOpen(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.all });
      if ('activeWorkoutMismatch' in result) {
        Alert.alert('Workout already active', 'Resume your current workout before starting another one.');
      }
      router.push({ pathname: '/(app)/active', params: { session: result.sessionId } });
    },
    onSettled: () => {
      startRequested.current = false;
    },
  });

  const chooseWorkout = (workoutId: string) => {
    if (startRequested.current) return;
    startRequested.current = true;
    start.mutate(workoutId);
  };

  if (query.isLoading) return <LoadingScreen label="Loading dashboard…" />;
  const data = query.data;
  if (!data) {
    return (
      <Screen>
        <PageHeader title="Dashboard" />
        <ErrorBanner message={errorMessage(query.error, 'Could not load dashboard.')} />
        <Button title="Retry" onPress={() => void query.refetch()} />
      </Screen>
    );
  }

  const activeDateSet = new Set(data.activeDates);
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - 6 + index);
    return {
      label: date.toLocaleDateString(undefined, { weekday: 'narrow' }),
      active: activeDateSet.has(date.toDateString()),
    };
  });

  return (
    <Screen
      refreshing={query.isRefetching}
      onRefresh={() => void query.refetch()}
      safeBottom={false}
      footer={
        <View style={styles.startFooter}>
          <Button
            title="Start workout"
            loading={start.isPending}
            onPress={() => {
              start.reset();
              setRoutinePickerOpen(true);
            }}
            right={<ChevronRight color={colors.primaryText} size={18} />}
          />
        </View>
      }
    >
      <View style={styles.statsRow}>
        <StatTile
          label="This week"
          value={data.weeklyWorkouts}
          icon={<CalendarDays color={colors.primary} size={14} />}
          layout="dashboard"
        />
        <StatTile
          label="Consistency"
          value={`${data.consistency}%`}
          icon={<Trophy color={colors.primary} size={14} />}
          layout="dashboard"
        />
        <StatTile
          label="Workouts"
          value={data.totalSessions}
          icon={<BarChart3 color={colors.primary} size={14} />}
          layout="dashboard"
          footer={<WorkoutTrend change={data.monthOverMonthChange} />}
        />
      </View>

      <Card>
        <View style={styles.weekHeader}>
          <View>
            <Text style={styles.cardKicker}>LAST 7 DAYS</Text>
            <Text style={styles.cardTitle}>Training rhythm</Text>
          </View>
          <Text style={styles.weekCount}>{data.weeklyWorkouts}/7</Text>
        </View>
        <View style={styles.weekBars}>
          {week.map((day, index) => (
            <View key={`${day.label}-${index}`} style={styles.day}>
              <View style={styles.barTrack}>
                <View style={[styles.bar, { height: day.active ? `${55 + ((index * 17) % 40)}%` : '10%' }, day.active && styles.barActive]} />
              </View>
              <Text style={[styles.dayLabel, day.active && styles.dayActive]}>{day.label}</Text>
            </View>
          ))}
        </View>
      </Card>

      {data.activeSession ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/(app)/active', params: { session: data.activeSession!.id } })}
          style={({ pressed }) => [styles.activeBanner, pressed && styles.pressed]}
        >
          <View style={styles.activePulse} />
          <View style={styles.flex}>
            <Text style={styles.activeKicker}>WORKOUT ACTIVE</Text>
            <Text style={styles.activeName} numberOfLines={1}>{data.activeSession.workoutName}</Text>
          </View>
          <View style={styles.resumeButton}>
            <Text style={styles.resumeText}>Resume</Text>
            <Activity color={colors.primaryText} size={17} />
          </View>
        </Pressable>
      ) : null}

      {data.lastSession ? (
        <Pressable
          onPress={() => router.push({ pathname: '/(app)/history-detail', params: { id: data.lastSession!.id } })}
          style={({ pressed }) => [styles.lastSession, pressed && styles.pressed]}
        >
          <View style={styles.lastIcon}><Activity color={colors.primary} size={19} /></View>
          <View style={styles.flex}>
            <Text style={styles.cardKicker}>LAST WORKOUT</Text>
            <Text style={styles.activeName}>{data.lastSession.workoutName}</Text>
            <LastWorkoutTime endedAt={data.lastSession.endedAt} />
          </View>
          <ChevronRight color={colors.textMuted} size={20} />
        </Pressable>
      ) : null}

      <PickerModal
        visible={routinePickerOpen}
        title="Choose a workout"
        dismissible={!start.isPending}
        onClose={() => setRoutinePickerOpen(false)}
        style={styles.routineSheet}
      >
        {start.error ? <ErrorBanner message={errorMessage(start.error)} /> : null}
        {data.workouts.length ? data.workouts.map((workout) => {
          const starting = start.isPending && start.variables === workout.id;
          return (
            <Pressable
              key={workout.id}
              accessibilityRole="button"
              accessibilityState={{ disabled: start.isPending, busy: starting }}
              disabled={start.isPending}
              onPress={() => chooseWorkout(workout.id)}
              style={({ pressed }) => [styles.routineOption, pressed && styles.pressed]}
            >
              <Text style={styles.routineText}>{workout.name}</Text>
              {starting
                ? <ActivityIndicator size="small" color={colors.primary} />
                : <ChevronRight color={colors.textMuted} size={18} />}
            </Pressable>
          );
        }) : <Text style={styles.muted}>Create a routine from the Workouts tab first.</Text>}
      </PickerModal>
    </Screen>
  );
}

function LastWorkoutTime({ endedAt }: { endedAt: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  return <Text style={styles.muted}>{formatTimeAgo(endedAt, now)}</Text>;
}

const percentFormat = new Intl.NumberFormat(undefined, {
  style: 'percent',
  signDisplay: 'exceptZero',
  maximumFractionDigits: 1,
});

function WorkoutTrend({ change }: { change: number | null }) {
  const up = change === null || change > 0;
  const down = change !== null && change < 0;
  const color = up ? colors.success : down ? colors.destructive : colors.textMuted;
  const value = change === null ? 'New' : percentFormat.format(change);
  const label = change === null ? 'No workouts last month' : `${value} compared with last month`;
  return (
    <View accessible accessibilityLabel={label} style={styles.workoutTrend}>
      <View style={styles.workoutTrendValue}>
        {up && <ArrowUpRight size={11} color={color} />}
        {down && <ArrowDownRight size={11} color={color} />}
        <Text style={[styles.workoutTrendText, { color }]}>{value}</Text>
      </View>
      <Text style={styles.workoutTrendCaption}>vs last month</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.75 },
  activeBanner: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 13, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.primaryMuted },
  activePulse: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.primary },
  activeKicker: { color: colors.primary, fontFamily: fonts.monoSemibold, fontSize: 9, letterSpacing: 1.3 },
  activeName: { color: colors.text, fontFamily: fonts.sansSemibold, fontSize: 15, marginTop: 2 },
  resumeButton: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: 9, paddingHorizontal: 12 },
  resumeText: { color: colors.primaryText, fontFamily: fonts.sansSemibold, fontSize: 13 },
  startFooter: { paddingHorizontal: 18, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  cardKicker: { color: colors.textMuted, fontFamily: fonts.monoSemibold, fontSize: 9, letterSpacing: 1.2 },
  cardTitle: { color: colors.text, fontFamily: fonts.sansSemibold, fontSize: 18, marginTop: 4 },
  routineSheet: { width: '100%', maxWidth: 540, alignSelf: 'center' },
  routineOption: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 13, paddingVertical: 10, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface },
  routineText: { flex: 1, color: colors.text, fontFamily: fonts.sansMedium, fontSize: 14 },
  muted: { color: colors.textMuted, fontFamily: fonts.sans, fontSize: 12, lineHeight: 17 },
  statsRow: { flexDirection: 'row', gap: 8 },
  workoutTrend: { flexShrink: 1, minWidth: 0, alignItems: 'flex-end', gap: 2 },
  workoutTrendValue: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  workoutTrendText: { fontFamily: fonts.monoSemibold, fontSize: 10 },
  workoutTrendCaption: { color: colors.textMuted, fontFamily: fonts.sans, fontSize: 9, textAlign: 'right' },
  weekHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  weekCount: { color: colors.primary, fontFamily: fonts.monoSemibold, fontSize: 17 },
  weekBars: { height: 125, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 18 },
  day: { flex: 1, alignItems: 'center', gap: 8 },
  barTrack: { height: 94, width: 12, justifyContent: 'flex-end', borderRadius: 6, backgroundColor: colors.surface },
  bar: { width: 12, borderRadius: 6, backgroundColor: colors.border },
  barActive: { backgroundColor: colors.primary },
  dayLabel: { color: colors.textMuted, fontFamily: fonts.monoMedium, fontSize: 9 },
  dayActive: { color: colors.primary },
  lastSession: { flexDirection: 'row', alignItems: 'center', gap: 13, padding: 15, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg },
  lastIcon: { width: 42, height: 42, borderRadius: radius.md, backgroundColor: colors.primaryMuted, alignItems: 'center', justifyContent: 'center' },
});
