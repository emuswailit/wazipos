// Renders a single price discount. Fetches via usePriceDiscountDetails,
// which posts { action: "WholesalerPriceDiscountDetails", id } to
// /wholesalers/receipts through the dispatcher.

import { C } from '@/utils/looks';
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { Modal } from "@/components/common/Modal";
import { useAuth } from "@/context/AuthContext";
import { usePriceDiscountDetails } from "@/hooks/useDiscounts";
import {
    ActivityIndicator,
    Image,
    ScrollView,
    Text,
    View,
} from "react-native";
import { discountStatus, effectivePrices, type PriceDiscount } from "./types";
import { t } from '@/utils/i18n';

interface Props {
    visible: boolean;
    discountId?: string;
    onClose: () => void;
    onEdit?: (d: PriceDiscount) => void;
}

export default function PriceDiscountDetailsModal({
    visible,
    discountId,
    onClose,
    onEdit,
}: Props) {
    const { theme, isDarkMode } = useAuth();
    const surfaceMuted = isDarkMode ? C.nightLine : C.mist;

    const { data, isLoading, error } = usePriceDiscountDetails(
        visible ? discountId : undefined
    );

    const status = data ? discountStatus(data) : null;
    const prices = data ? effectivePrices(data) : null;
    const banner = data?.price_discount_banners?.[0];

    return (
        <Modal
            dockable
            visible={visible}
            onClose={onClose}
            title={data?.title ?? t('Price discount')}
            maxHeightRatio={0.9}
        >
            {isLoading || !data || !status || !prices ? (
                <View
                    style={{
                        flex: 1,
                        alignItems: "center",
                        justifyContent: "center",
                        paddingVertical: 80,
                    }}
                >
                    {error ? (
                        <Text style={{ color: theme.textDark, fontSize: 14 }}>
                            {error}
                        </Text>
                    ) : (
                        <ActivityIndicator />
                    )}
                </View>
            ) : (
                <>
                    <ScrollView
                        contentContainerStyle={{
                            paddingHorizontal: 16,
                            paddingTop: 16,
                            paddingBottom: 24,
                            gap: 16,
                        }}
                        showsVerticalScrollIndicator={false}
                    >
                        {banner ? (
                            <View
                                style={{
                                    width: "100%",
                                    aspectRatio: 16 / 9,
                                    borderRadius: 12,
                                    overflow: "hidden",
                                    backgroundColor: surfaceMuted,
                                }}
                            >
                                <Image
                                    source={{
                                        uri:
                                            banner.thumbnail ??
                                            banner.price_discount_banner,
                                    }}
                                    style={{ width: "100%", height: "100%" }}
                                    resizeMode="cover"
                                />
                            </View>
                        ) : null}

                        <View
                            style={{
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                            }}
                        >
                            <View style={{ flexDirection: "row", gap: 16 }}>
                                <Meta label={t('Starts')} value={data.start} />
                                <Meta label={t('Ends')} value={data.end} />
                            </View>
                            <Badge tone={status.tone}>{status.label}</Badge>
                        </View>

                        <Section title={t('Offer')}>
                            <Row
                                label={t('Normal price')}
                                value={`KSh ${prices.normal}`}
                            />
                            <Row
                                label={t('Offer price')}
                                value={`KSh ${prices.offer}`}
                            />
                            <Row
                                label={t('Percent off')}
                                value={`${Number(data.percent).toFixed(2)}%`}
                            />
                            <Row
                                label={t('Per unit saving')}
                                value={`KSh ${(
                                    Number(prices.normal) - Number(prices.offer)
                                ).toFixed(2)}`}
                            />
                        </Section>

                        <Section title={t('Receipt')}>
                            <Text
                                style={{
                                    color: theme.text,
                                    fontSize: 14,
                                    fontWeight: "500",
                                }}
                            >
                                {data.product_title ??
                                    data.wholesaler_receipt_title ??
                                    t('Receipt #{wholesaler_receipt}', { wholesaler_receipt: data.wholesaler_receipt })}
                            </Text>
                        </Section>
                    </ScrollView>

                    <View
                        style={{
                            paddingHorizontal: 16,
                            paddingVertical: 12,
                            borderTopColor: theme.border,
                            borderTopWidth: 1,
                            gap: 8,
                        }}
                    >
                        <Button onPress={() => onEdit?.(data)} size="lg">
                            {t('Edit discount')}
                        </Button>
                        <Button variant="ghost" onPress={onClose}>
                            {t('Close')}
                        </Button>
                    </View>
                </>
            )}
        </Modal>
    );
}

/* ============================ local atoms ============================ */

function Section({
    title,
    children,
}: {
    title: string;
    children: React.ReactNode;
}) {
    const { theme } = useAuth();
    return (
        <View
            style={{
                backgroundColor: theme.surface,
                borderColor: theme.border,
                borderWidth: 1,
                borderRadius: 16,
                overflow: "hidden",
            }}
        >
            <View
                style={{
                    paddingHorizontal: 16,
                    paddingVertical: 12,
                    borderBottomColor: theme.border,
                    borderBottomWidth: 1,
                }}
            >
                <Text
                    style={{
                        color: theme.text,
                        fontSize: 15,
                        fontWeight: "600",
                    }}
                >
                    {title}
                </Text>
            </View>
            <View
                style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 12 }}
            >
                {children}
            </View>
        </View>
    );
}

function Row({ label, value }: { label: string; value: string }) {
    const { theme } = useAuth();
    return (
        <View
            style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
            }}
        >
            <Text style={{ color: theme.textDark, fontSize: 14 }}>{label}</Text>
            <Text
                style={{ color: theme.text, fontSize: 14, fontWeight: "600" }}
            >
                {value}
            </Text>
        </View>
    );
}

function Meta({ label, value }: { label: string; value: string }) {
    const { theme } = useAuth();
    return (
        <View style={{ gap: 2 }}>
            <Text
                style={{
                    color: theme.textDark,
                    fontSize: 12,
                    fontWeight: "500",
                    letterSpacing: 0.5,
                    textTransform: "uppercase",
                }}
            >
                {label}
            </Text>
            <Text
                style={{ color: theme.text, fontSize: 14, fontWeight: "500" }}
            >
                {value}
            </Text>
        </View>
    );
}