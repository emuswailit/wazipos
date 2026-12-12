// components/farm/MyFarmWork.tsx — a farm worker's day: my tasks (start / done), the equipment I
// hold, and the inputs issued to me. Recording the flock's day and milking are open to staff too.

import farmsApi from '@/api/farmsApi';
import { useListTokens } from '@/components/common/listScreen';
import { Card, Muted, Row, Status, useLoad } from '@/components/transport/ui';
import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Round } from './Customers';
import Dairy from './Dairy';
import Poultry from './Poultry';
import { TaskList } from './Tasks';

export default function MyFarmWork() {
    const { theme } = useListTokens();
    const { data, error, loading, reload } = useLoad<any>(() => farmsApi.myWork());
    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48, maxWidth: 1000, width: '100%', alignSelf: 'center' }}>
            <View style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>My farm work</Text>
                <Muted>Your tasks, the equipment you hold, and the daily records.</Muted>
            </View>
            {!data ? (
                <Status error={error} loading={loading} />
            ) : (
                <>
                    {data.note ? <Muted>{data.note}</Muted> : null}
                    <Card title="My tasks">
                        <TaskList tasks={data.tasks} onChanged={reload} />
                    </Card>
                    <Card title="Equipment with me" sub="Return it to the store when you finish.">
                        {data.equipment.map((x: any) => (
                            <Row key={x.id} cells={[x.title, x.condition.toLowerCase(), x.issued_at?.slice(0, 10) ?? '']} />
                        ))}
                        {!data.equipment.length ? <Muted>Nothing issued to you.</Muted> : null}
                    </Card>
                    <Card title="Inputs given to me">
                        {data.inputs.map((m: any) => (
                            <Row key={m.id} cells={[m.item, `${Math.abs(Number(m.quantity))} ${m.unit}`, m.plot ?? '', m.created.slice(0, 10)]} />
                        ))}
                        {!data.inputs.length ? <Muted>None yet.</Muted> : null}
                    </Card>
                </>
            )}
            <Round />
            <Card title="Poultry">
                <Poultry />
            </Card>
            <Card title="Dairy">
                <Dairy />
            </Card>
        </ScrollView>
    );
}
