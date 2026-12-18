import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  TextInput,
  Modal,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppColors } from '../../theme/colors';
import { useAppTheme } from '../../theme/themeStore';
import { apiClient } from '../../services/apiClient';
import { FormKeyboardAvoid } from '../../components/common/FormKeyboardAvoid';
import { mapHotelCommission, mapSettlementBatch, money } from './adminFinanceMappers';

export const AdminRestaurantCommissionsScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const { theme } = useAppTheme();
  const [hotels, setHotels] = useState<ReturnType<typeof mapHotelCommission>[]>([]);
  const [batches, setBatches] = useState<ReturnType<typeof mapSettlementBatch>[]>([]);
  const [activeTab, setActiveTab] = useState<'RESTAURANTS' | 'BATCHES'>('RESTAURANTS');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [rateModalVisible, setRateModalVisible] = useState(false);
  const [selectedHotel, setSelectedHotel] = useState<ReturnType<typeof mapHotelCommission> | null>(
    null,
  );
  const [newRate, setNewRate] = useState('');
  const [isSavingRate, setIsSavingRate] = useState(false);

  const [settlementModalVisible, setSettlementModalVisible] = useState(false);
  const [settlementHotel, setSettlementHotel] = useState<ReturnType<
    typeof mapHotelCommission
  > | null>(null);
  const [proofs, setProofs] = useState<Record<number, string>>({});
  const [collectionRef, setCollectionRef] = useState('');
  const [isCreatingBatch, setIsCreatingBatch] = useState(false);

  const fetchData = useCallback(async (refreshing = false) => {
    if (refreshing) setIsRefreshing(true);
    else setIsLoading(true);
    setErrorMessage(null);
    try {
      const [hotelsRes, batchesRes] = await Promise.all([
        apiClient.get<any>('/admin/hotel-commissions'),
        apiClient.get<any>('/admin/settlement-batches'),
      ]);
      const hotelsData = hotelsRes.data?.data ?? hotelsRes.data;
      const batchesData = batchesRes.data?.data ?? batchesRes.data;
      setHotels(Array.isArray(hotelsData) ? hotelsData.map(mapHotelCommission) : []);
      setBatches(Array.isArray(batchesData) ? batchesData.map(mapSettlementBatch) : []);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Could not load commission data';
      setErrorMessage(msg);
      console.warn('[AdminHotelCommissions] Fetch error:', msg);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchData();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchData]);

  const openRateModal = (h: ReturnType<typeof mapHotelCommission>) => {
    setSelectedHotel(h);
    setNewRate(String(h.ratePercent || 15));
    setRateModalVisible(true);
  };

  const handleSaveRate = async () => {
    if (!selectedHotel) return;
    const rate = parseFloat(newRate);
    if (isNaN(rate) || rate < 0 || rate > 100) {
      Alert.alert('Invalid Rate', 'Commission rate must be between 0% and 100%.');
      return;
    }
    setIsSavingRate(true);
    try {
      await apiClient.put<any>(`/admin/restaurants/${selectedHotel.restaurantId}/commission-rate`, {
        commissionRatePercent: rate,
      });
      Alert.alert('Success', `Prospective commission rate updated to ${rate}%`);
      setRateModalVisible(false);
      fetchData(true);
    } catch (err: any) {
      Alert.alert('Error', err?.response?.data?.message || err?.message || 'Could not update rate');
    } finally {
      setIsSavingRate(false);
    }
  };

  const openSettlementModal = (h: ReturnType<typeof mapHotelCommission>) => {
    setSettlementHotel(h);
    setCollectionRef(`COL-${Date.now().toString(36).toUpperCase()}`);
    setSettlementModalVisible(true);
  };

  const handleCreateSettlement = async () => {
    if (!settlementHotel) return;
    setIsCreatingBatch(true);
    try {
      // Backend computes amount from PENDING ledger rows; amount is not accepted on create.
      await apiClient.post<any>('/admin/settlement-batches', {
        restaurantId: settlementHotel.restaurantId,
        referenceProof: collectionRef.trim() || undefined,
        periodEnd: new Date().toISOString(),
      });
      Alert.alert(
        'Batch Created',
        'Settlement batch created from pending ledger entries. You can approve it next.',
      );
      setSettlementModalVisible(false);
      setActiveTab('BATCHES');
      fetchData(true);
    } catch (err: any) {
      Alert.alert(
        'Error',
        err?.response?.data?.message || err?.message || 'Could not create settlement',
      );
    } finally {
      setIsCreatingBatch(false);
    }
  };

  const handleApproveBatch = (batchId: number) => {
    const batch = batches.find((b) => b.id === batchId);
    const proof = (proofs[batchId] || batch?.reference || '').trim();
    if (!proof) return Alert.alert('Receipt required', 'Enter the verified collection reference.');

    Alert.alert(
      'Approve Settlement Batch',
      'Approving marks associated ledger entries as SETTLED and clears pending balance. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Approve',
          onPress: async () => {
            try {
              await apiClient.post<any>(`/admin/settlement-batches/${batchId}/approve`, {
                referenceProof: proof,
              });
              Alert.alert('Success', 'Batch approved and settled successfully.');
              fetchData(true);
            } catch (err: any) {
              Alert.alert('Approval Failed', err?.response?.data?.message || err?.message);
            }
          },
        },
      ],
    );
  };

  const isApproved = (status: string) => status.toUpperCase() === 'APPROVED';

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <View
        style={[
          styles.header,
          { backgroundColor: theme.surface, borderBottomColor: theme.cardBorder },
        ]}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          accessibilityRole="button"
        >
          <Ionicons name="arrow-back" size={24} color={theme.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: theme.textPrimary }]}>
          Restaurant Commissions & Settlement
        </Text>
        <View style={{ width: 24 }} />
      </View>

      <View
        style={[
          styles.tabBar,
          { backgroundColor: theme.surface, borderBottomColor: theme.cardBorder },
        ]}
      >
        <TouchableOpacity
          style={[
            styles.tabItem,
            activeTab === 'RESTAURANTS' && [
              styles.tabItemActive,
              { borderBottomColor: theme.primary },
            ],
          ]}
          onPress={() => setActiveTab('RESTAURANTS')}
        >
          <Text
            style={[
              styles.tabText,
              { color: theme.textSecondary },
              activeTab === 'RESTAURANTS' && { color: theme.primary },
            ]}
          >
            Hotels Ledger
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.tabItem,
            activeTab === 'BATCHES' && [styles.tabItemActive, { borderBottomColor: theme.primary }],
          ]}
          onPress={() => setActiveTab('BATCHES')}
        >
          <Text
            style={[
              styles.tabText,
              { color: theme.textSecondary },
              activeTab === 'BATCHES' && { color: theme.primary },
            ]}
          >
            Settlement Batches
          </Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={AppColors.primary} />
          <Text style={styles.loadingText}>Loading ledger records...</Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.centerContainer}>
          <Ionicons name="alert-circle-outline" size={48} color="#EF4444" />
          <Text style={styles.errorText}>{errorMessage}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => fetchData()}>
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : activeTab === 'RESTAURANTS' ? (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => fetchData(true)}
              tintColor={AppColors.primary}
            />
          }
        >
          {hotels.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Ionicons name="business-outline" size={48} color={AppColors.textSecondary} />
              <Text style={styles.emptyText}>No hotels found yet.</Text>
            </View>
          ) : (
            hotels.map((h) => (
              <View key={h.restaurantId} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.hotelName}>{h.restaurantName}</Text>
                    <Text style={styles.hotelPhone}>ID #{h.restaurantId}</Text>
                  </View>
                  <TouchableOpacity style={styles.ratePill} onPress={() => openRateModal(h)}>
                    <Text style={styles.ratePillText}>{h.ratePercent}% Rate</Text>
                    <Ionicons name="pencil" size={12} color={AppColors.primary} />
                  </TouchableOpacity>
                </View>

                <View style={styles.statsRow}>
                  <View style={styles.statCol}>
                    <Text style={styles.statLabel}>Delivered</Text>
                    <Text style={styles.statVal}>{h.deliveredOrdersCount}</Text>
                  </View>
                  <View style={styles.statCol}>
                    <Text style={styles.statLabel}>Gross Sales</Text>
                    <Text style={styles.statVal}>₹{money(h.grossSales)}</Text>
                  </View>
                  <View style={styles.statCol}>
                    <Text style={styles.statLabel}>Commission</Text>
                    <Text style={[styles.statVal, { color: AppColors.primary }]}>
                      ₹{money(h.totalCommission)}
                    </Text>
                  </View>
                </View>

                {/* Payment Method Breakdown: Online vs COD */}
                <View
                  style={{
                    backgroundColor: '#0F172A',
                    borderRadius: 10,
                    padding: 10,
                    marginTop: 10,
                    borderWidth: 1,
                    borderColor: '#334155',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      color: '#94A3B8',
                      marginBottom: 6,
                      textTransform: 'uppercase',
                    }}
                  >
                    Cashflow & Settlement Flow Breakdown
                  </Text>

                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      marginBottom: 4,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: '#CBD5E1' }}>
                      Online Orders (Payout Due):
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#10B981' }}>
                      ₹{money(h.adminPayableToPartner)}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 10, color: '#64748B', marginBottom: 6 }}>
                    Gross Online: ₹{money(h.onlineSalesAmount)} less {h.ratePercent}% comm
                  </Text>

                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      marginBottom: 4,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: '#CBD5E1' }}>
                      COD Orders (Comm to Collect):
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#EF4444' }}>
                      ₹{money(h.partnerPayableToAdmin)}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 10, color: '#64748B', marginBottom: 8 }}>
                    Partner kept 100% cash; admin collects {h.ratePercent}% commission
                  </Text>

                  <View style={{ height: 1, backgroundColor: '#334155', marginVertical: 4 }} />

                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>
                      Net Settlement Position:
                    </Text>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: '800',
                        color: h.netSettlementBalance >= 0 ? '#10B981' : '#F59E0B',
                      }}
                    >
                      {h.netSettlementBalance >= 0
                        ? `Pay Partner: ₹${money(h.netSettlementBalance)}`
                        : `Collect from Partner: ₹${money(Math.abs(h.netSettlementBalance))}`}
                    </Text>
                  </View>
                </View>

                <View style={styles.balanceRow}>
                  <View>
                    <Text style={styles.balLabel}>Pending Collectible Balance</Text>
                    <Text style={styles.balVal}>₹{money(h.pendingBalance)}</Text>
                    <Text style={styles.settledHint}>Settled: ₹{money(h.settledAmount)}</Text>
                  </View>
                  {h.pendingBalance > 0 && (
                    <TouchableOpacity
                      style={styles.settleBtn}
                      onPress={() => openSettlementModal(h)}
                    >
                      <Text style={styles.settleBtnText}>Create Batch</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ))
          )}
        </ScrollView>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => fetchData(true)}
              tintColor={AppColors.primary}
            />
          }
        >
          {batches.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Ionicons name="documents-outline" size={48} color={AppColors.textSecondary} />
              <Text style={styles.emptyText}>No settlement batches created yet.</Text>
            </View>
          ) : (
            batches.map((b) => (
              <View key={b.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.hotelName}>{b.restaurantName}</Text>
                    <Text style={styles.hotelPhone}>
                      {b.batchNumber}
                      {b.reference ? ` • ${b.reference}` : ''}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.statusPill,
                      { backgroundColor: isApproved(b.status) ? '#10B98120' : '#F59E0B20' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusText,
                        { color: isApproved(b.status) ? '#10B981' : '#F59E0B' },
                      ]}
                    >
                      {b.status}
                    </Text>
                  </View>
                </View>

                <View style={styles.batchMeta}>
                  <Text style={styles.batchAmount}>₹{money(b.amount)}</Text>
                  <Text style={styles.batchDate}>
                    {b.orderCount ? `${b.orderCount} orders • ` : ''}
                    {b.createdAt ? new Date(b.createdAt).toLocaleDateString() : ''}
                  </Text>
                </View>

                {b.status === 'PENDING_APPROVAL' && !b.reference && (
                  <TextInput
                    style={[styles.modalInput, { color: theme.textPrimary }]}
                    placeholder="Verified collection receipt"
                    maxLength={100}
                    placeholderTextColor={theme.textSecondary}
                    value={proofs[b.id] || ''}
                    onChangeText={(value) => setProofs((prev) => ({ ...prev, [b.id]: value }))}
                  />
                )}
                {b.status === 'PENDING_APPROVAL' && (
                  <TouchableOpacity
                    style={styles.approveBtn}
                    onPress={() => handleApproveBatch(b.id)}
                  >
                    <Ionicons name="checkmark-circle-outline" size={16} color="#FFF" />
                    <Text style={styles.approveBtnText}>Approve & Settle</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))
          )}
        </ScrollView>
      )}

      <Modal
        visible={rateModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setRateModalVisible(false)}
      >
        <FormKeyboardAvoid>
          <View style={styles.modalOverlay}>
            <View style={[styles.modalBox, { backgroundColor: theme.surface }]}>
              <Text style={[styles.modalHeading, { color: theme.textPrimary }]}>
                Set Prospective Commission Rate
              </Text>
              <Text style={styles.modalSub}>{selectedHotel?.restaurantName}</Text>
              <TextInput
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: theme.background,
                    color: theme.textPrimary,
                    borderColor: theme.cardBorder,
                  },
                ]}
                value={newRate}
                onChangeText={setNewRate}
                keyboardType="numeric"
                placeholder="e.g. 15.0"
                placeholderTextColor={theme.textTertiary}
              />
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => setRateModalVisible(false)}
                >
                  <Text style={[styles.cancelBtnText, { color: theme.textSecondary }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.confirmBtn, { backgroundColor: theme.primary }]}
                  onPress={handleSaveRate}
                  disabled={isSavingRate}
                >
                  {isSavingRate ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <Text style={styles.confirmBtnText}>Save Rate</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </FormKeyboardAvoid>
      </Modal>

      <Modal
        visible={settlementModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSettlementModalVisible(false)}
      >
        <FormKeyboardAvoid>
          <View style={styles.modalOverlay}>
            <View style={[styles.modalBox, { backgroundColor: theme.surface }]}>
              <Text style={[styles.modalHeading, { color: theme.textPrimary }]}>
                Create Collection Batch
              </Text>
              <Text style={styles.modalSub}>{settlementHotel?.restaurantName}</Text>
              <Text style={[styles.hintText, { color: theme.textSecondary }]}>
                Pending balance ₹{money(settlementHotel?.pendingBalance)}. Only unbatched entries
                through today will be included.
              </Text>

              <Text style={[styles.inputLabel, { color: theme.textSecondary }]}>
                Collection Reference / Receipt
              </Text>
              <TextInput
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: theme.background,
                    color: theme.textPrimary,
                    borderColor: theme.cardBorder,
                  },
                ]}
                value={collectionRef}
                onChangeText={setCollectionRef}
                placeholder="e.g. CHEQUE-10294 or CASH-REC"
                placeholderTextColor={theme.textTertiary}
              />

              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => setSettlementModalVisible(false)}
                >
                  <Text style={[styles.cancelBtnText, { color: theme.textSecondary }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.confirmBtn, { backgroundColor: theme.primary }]}
                  onPress={handleCreateSettlement}
                  disabled={isCreatingBatch}
                >
                  {isCreatingBatch ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <Text style={styles.confirmBtnText}>Create Batch</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </FormKeyboardAvoid>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: AppColors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 48,
    paddingBottom: 16,
    backgroundColor: AppColors.surface,
    borderBottomWidth: 1,
    borderBottomColor: AppColors.border,
  },
  backBtn: { padding: 4 },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFF',
    flexShrink: 1,
    textAlign: 'center',
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: AppColors.surface,
    borderBottomWidth: 1,
    borderBottomColor: AppColors.border,
  },
  tabItem: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  tabItemActive: { borderBottomWidth: 2, borderBottomColor: AppColors.primary },
  tabText: { color: AppColors.textSecondary, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: AppColors.primary },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  loadingText: { marginTop: 12, color: AppColors.textSecondary },
  errorText: { marginTop: 12, color: '#FCA5A5', textAlign: 'center' },
  retryBtn: {
    marginTop: 16,
    backgroundColor: AppColors.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryBtnText: { color: '#FFF', fontWeight: '700' },
  scrollContent: { padding: 16, paddingBottom: 40 },
  card: {
    backgroundColor: AppColors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: AppColors.border,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  hotelName: { fontSize: 16, fontWeight: '700', color: '#FFF' },
  hotelPhone: { fontSize: 12, color: AppColors.textSecondary, marginTop: 2 },
  ratePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: AppColors.primary + '20',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  ratePillText: { color: AppColors.primary, fontSize: 12, fontWeight: '700' },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
    borderTopWidth: 1,
    borderTopColor: AppColors.border,
    paddingTop: 12,
  },
  statCol: { alignItems: 'center', flex: 1 },
  statLabel: { fontSize: 11, color: AppColors.textSecondary },
  statVal: { fontSize: 15, fontWeight: '700', color: '#FFF', marginTop: 4 },
  balanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 16,
    backgroundColor: AppColors.background,
    padding: 12,
    borderRadius: 8,
  },
  balLabel: { fontSize: 11, color: AppColors.textSecondary },
  balVal: { fontSize: 16, fontWeight: '800', color: AppColors.yellow, marginTop: 2 },
  settledHint: { fontSize: 11, color: AppColors.textSecondary, marginTop: 2 },
  settleBtn: {
    backgroundColor: AppColors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 6,
  },
  settleBtnText: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  statusPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  statusText: { fontSize: 11, fontWeight: '700' },
  batchMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
  },
  batchAmount: { fontSize: 18, fontWeight: '800', color: '#FFF' },
  batchDate: { fontSize: 12, color: AppColors.textSecondary, flexShrink: 1, textAlign: 'right' },
  approveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#10B981',
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 12,
  },
  approveBtnText: { color: '#FFF', fontSize: 13, fontWeight: '700' },
  emptyContainer: { alignItems: 'center', marginTop: 60 },
  emptyText: { marginTop: 12, color: AppColors.textSecondary },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalBox: { width: '100%', backgroundColor: AppColors.surface, borderRadius: 16, padding: 20 },
  modalHeading: { fontSize: 16, fontWeight: '700', color: '#FFF' },
  modalSub: { fontSize: 13, color: AppColors.primary, marginTop: 4, marginBottom: 12 },
  hintText: { fontSize: 12, color: AppColors.textSecondary, marginBottom: 12 },
  inputLabel: { fontSize: 12, color: AppColors.textSecondary, marginTop: 8, marginBottom: 4 },
  modalInput: {
    backgroundColor: AppColors.background,
    borderWidth: 1,
    borderColor: AppColors.border,
    borderRadius: 8,
    color: '#FFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 20 },
  cancelBtn: { paddingVertical: 10, paddingHorizontal: 16 },
  cancelBtnText: { color: AppColors.textSecondary, fontWeight: '600' },
  confirmBtn: {
    backgroundColor: AppColors.primary,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
  },
  confirmBtnText: { color: '#FFF', fontWeight: '700' },
});
