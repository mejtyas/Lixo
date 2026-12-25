import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Download, Ellipsis, History, Trash2, Trophy } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, EmptyState, ErrorBanner, LoadingScreen, PageHeader, Screen, StatTile } from '@/components/ui';
import { colors, fonts, radius, shadow } from '@/constants/theme';
import { formatDate, formatDurationMs } from '@/lib/format';
import { queryKeys } from '@/lib/query-keys';
import { exportHistory } from '@/services/export-history';
import { clearCompletedHistory, deleteHistorySession, fetchHistoryPage } from '@/services/history';
import { errorMessage } from '@/services/shared';

const historyActions = [
  { id: 'csv', title: 'Export CSV', icon: Download },
  { id: 'xlsx', title: 'Export XLSX', icon: Download },
  { id: 'clear', title: 'Clear history', icon: Trash2 },
] as const;
type HistoryAction = (typeof historyActions)[number]['id'];

export default function HistoryScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [menuTop, setMenuTop] = useState<number | null>(null);
  const menuTrigger = useRef<View>(null);
  const actionAfterDismiss = useRef<HistoryAction | null>(null);
  const insets = useSafeAreaInsets();
  const query = useQuery({ queryKey: queryKeys.history(page), queryFn: () => fetchHistoryPage(page) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKeys.all });
  const remove = useMutation({ mutationFn: (id: string) => deleteHistorySession(id), onSuccess: invalidate });
  const clear = useMutation({ mutationFn: () => clearCompletedHistory(), onSuccess: async () => { setPage(1); await invalidate(); } });
  const share = useMutation({ mutationFn: (format: 'csv' | 'xlsx') => exportHistory(format) });

  const confirmClear = () => Alert.alert('Clear completed history?', 'All completed sessions and their sets will be permanently deleted.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete all', style: 'destructive', onPress: () => clear.mutate() },
  ]);
  const confirmDelete = (id: string) => Alert.alert('Delete this session?', 'This cannot be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => remove.mutate(id) },
  ]);

  const actionsPending = share.isPending || clear.isPending;
  const closeMenu = () => setMenuTop(null);
  const runAction = (action: HistoryAction) => {
    if (action === 'clear') confirmClear();
    else share.mutate(action);
  };
  const pickAction = (action: HistoryAction) => {
    if (actionAfterDismiss.current) return;
    // Dismiss before presenting the iOS share sheet or the web confirmation.
    const waitForDismiss = Platform.OS === 'ios' || Platform.OS === 'web';
    if (waitForDismiss) actionAfterDismiss.current = action;
    closeMenu();
    if (!waitForDismiss) runAction(action);
  };

  if (query.isLoading) return <LoadingScreen label="Loading history…" />;
  const data = query.data;
  return (
    <Screen refreshing={query.isRefetching} onRefresh={() => void query.refetch()} safeBottom={false}>
      <PageHeader
        title="History"
        subtitle="Completed sessions, newest first."
        icon={<History color={colors.primary} size={21} />}
        action={data?.totalSessions ? (
          <View ref={menuTrigger} collapsable={false}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="History actions"
              accessibilityState={{ expanded: menuTop !== null, disabled: actionsPending, busy: actionsPending }}
              disabled={actionsPending}
              onPress={() => menuTrigger.current?.measureInWindow((_x, y, _width, height) => setMenuTop(y + height + 6))}
              style={({ pressed }) => [styles.menuButton, pressed && styles.pressed]}
            >
              {actionsPending ? <ActivityIndicator size="small" color={colors.text} /> : <Ellipsis color={colors.text} size={21} />}
            </Pressable>
          </View>
        ) : null}
      />
      <Modal
        visible={menuTop !== null}
        transparent
        onRequestClose={closeMenu}
        onDismiss={() => {
          const action = actionAfterDismiss.current;
          actionAfterDismiss.current = null;
          if (action) runAction(action);
        }}
      >
        <View style={styles.menuOverlay}>
          <Pressable accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={closeMenu} />
          <View accessibilityViewIsModal style={[styles.menu, { top: menuTop ?? 0, right: insets.right + 18 }]}>
            {historyActions.map(({ id, title, icon: Icon }) => {
              const color = id === 'clear' ? colors.destructive : colors.text;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="button"
                  onPress={() => pickAction(id)}
                  style={({ pressed }) => [styles.menuItem, pressed && styles.menuItemPressed]}
                >
                  <Icon color={color} size={16} />
                  <Text style={[styles.menuText, { color }]}>{title}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Modal>
      {query.error || remove.error || clear.error || share.error ? <ErrorBanner message={errorMessage(query.error ?? remove.error ?? clear.error ?? share.error)} /> : null}
      {data?.totalSessions ? (
        <View style={styles.stats}>
          <StatTile label="Sessions" value={data.totalSessions} icon={<Trophy color={colors.primary} size={17} />} />
          <StatTile label="Total time" value={formatDurationMs(data.totalMinutes * 60_000)} icon={<Clock color={colors.primary} size={17} />} />
          <StatTile label="Average" value={formatDurationMs(data.averageMinutes * 60_000)} icon={<CalendarDays color={colors.primary} size={17} />} />
        </View>
      ) : null}
      {data?.items.length ? (
        <View style={styles.list}>
          {data.items.map((session) => (
            <Card key={session.id} style={styles.sessionCard}>
              <Pressable
                style={styles.sessionMain}
                onPress={() => router.push({ pathname: '/(app)/history-detail', params: { id: session.id } })}
              >
                <View style={styles.sessionIcon}><History color={colors.primary} size={18} /></View>
                <View style={styles.flex}>
                  <Text style={styles.sessionName}>{session.workoutName}</Text>
                  <Text style={styles.sessionMeta}>{formatDate(session.startedAt)} · {session.duration}</Text>
                </View>
                <ChevronRight color={colors.textMuted} size={20} />
              </Pressable>
              <Pressable accessibilityLabel={`Delete ${session.workoutName}`} onPress={() => confirmDelete(session.id)} style={styles.deleteButton}>
                <Trash2 color={colors.destructive} size={16} />
              </Pressable>
            </Card>
          ))}
          {data.totalPages > 1 ? (
            <View style={styles.pagination}>
              <Button title="Previous" compact variant="outline" disabled={page <= 1} onPress={() => setPage((current) => Math.max(1, current - 1))} left={<ChevronLeft color={colors.text} size={16} />} />
              <Text style={styles.pageText}>{page} / {data.totalPages}</Text>
              <Button title="Next" compact variant="outline" disabled={page >= data.totalPages} onPress={() => setPage((current) => current + 1)} right={<ChevronRight color={colors.text} size={16} />} />
            </View>
          ) : null}
        </View>
      ) : (
        <EmptyState title="No history yet" body="Finish a workout and it will appear here with sets, duration and rest segments." />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  menuButton: { width: 38, height: 38, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  pressed: { opacity: 0.75 },
  menuOverlay: { flex: 1 },
  menu: { position: 'absolute', width: 168, padding: 4, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, ...shadow },
  menuItem: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 9, paddingHorizontal: 10, borderRadius: radius.sm },
  menuItemPressed: { backgroundColor: colors.surfaceRaised },
  menuText: { fontFamily: fonts.sansSemibold, fontSize: 13 },
  stats: { flexDirection: 'row', gap: 8 },
  list: { gap: 9 },
  sessionCard: { padding: 0, flexDirection: 'row', alignItems: 'stretch', overflow: 'hidden' },
  sessionMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  sessionIcon: { width: 40, height: 40, borderRadius: radius.md, backgroundColor: colors.primaryMuted, alignItems: 'center', justifyContent: 'center' },
  sessionName: { color: colors.text, fontFamily: fonts.sansSemibold, fontSize: 15 },
  sessionMeta: { color: colors.textMuted, fontFamily: fonts.sans, fontSize: 11, marginTop: 4 },
  deleteButton: { width: 48, alignItems: 'center', justifyContent: 'center', borderLeftWidth: 1, borderLeftColor: colors.border },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 10 },
  pageText: { color: colors.textMuted, fontFamily: fonts.monoMedium, fontSize: 11 },
});
