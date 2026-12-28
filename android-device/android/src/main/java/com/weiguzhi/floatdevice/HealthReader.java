package com.weiguzhi.floatdevice;

import android.content.Context;
import android.health.connect.AggregateRecordsGroupedByPeriodResponse;
import android.health.connect.AggregateRecordsRequest;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.LocalTimeRangeFilter;
import android.health.connect.ReadRecordsRequestUsingFilters;
import android.health.connect.ReadRecordsResponse;
import android.health.connect.TimeInstantRangeFilter;
import android.health.connect.datatypes.AggregationType;
import android.health.connect.datatypes.HeartRateRecord;
import android.health.connect.datatypes.SleepSessionRecord;
import android.health.connect.datatypes.StepsRecord;
import android.os.OutcomeReceiver;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.Period;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/** 读最近 30 天的步数、睡眠和心率。只在 Android 14+ 上被加载。 */
final class HealthReader {
    private static final int DAYS = 30;

    private interface Query<T> {
        void run(OutcomeReceiver<T, HealthConnectException> receiver);
    }

    private static <T> T await(Query<T> query) throws Exception {
        LinkedBlockingQueue<Object> queue = new LinkedBlockingQueue<>();
        query.run(new OutcomeReceiver<T, HealthConnectException>() {
            @Override
            public void onResult(T result) { queue.add(result); }

            @Override
            public void onError(HealthConnectException error) { queue.add(error); }
        });
        Object answer = queue.poll(15, TimeUnit.SECONDS);
        if (answer == null) throw new Exception("读取超时");
        if (answer instanceof Exception) throw (Exception) answer;
        @SuppressWarnings("unchecked")
        T result = (T) answer;
        return result;
    }

    static void read(Context context, boolean steps, boolean sleep, boolean heart, PluginCall call) {
        ExecutorService executor = Executors.newFixedThreadPool(2);
        executor.execute(() -> {
            try {
                HealthConnectManager manager = context.getSystemService(HealthConnectManager.class);
                Map<String, JSObject> days = new TreeMap<>();
                if (steps) daily(manager, executor, StepsRecord.STEPS_COUNT_TOTAL, "steps", days);
                if (heart) daily(manager, executor, HeartRateRecord.BPM_AVG, "heartRate", days);
                if (sleep) sleep(manager, executor, days);
                JSArray list = new JSArray();
                for (JSObject day : days.values()) list.put(day);
                call.resolve(new JSObject().put("supported", true).put("granted", true).put("days", list));
            } catch (Exception e) {
                call.reject("读取健康数据失败：" + e.getMessage());
            } finally {
                executor.shutdown();
            }
        });
    }

    private static JSObject day(Map<String, JSObject> days, LocalDate date) {
        return days.computeIfAbsent(date.toString(), key -> new JSObject().put("date", key));
    }

    private static void daily(HealthConnectManager manager, ExecutorService executor, AggregationType<Long> type,
                              String name, Map<String, JSObject> days) throws Exception {
        LocalDate today = LocalDate.now();
        AggregateRecordsRequest<Long> request = new AggregateRecordsRequest.Builder<Long>(
            new LocalTimeRangeFilter.Builder()
                .setStartTime(today.minusDays(DAYS - 1).atStartOfDay())
                .setEndTime(today.plusDays(1).atStartOfDay())
                .build())
            .addAggregationType(type)
            .build();
        List<AggregateRecordsGroupedByPeriodResponse<Long>> groups =
            await(receiver -> manager.aggregateGroupByPeriod(request, Period.ofDays(1), executor, receiver));
        for (AggregateRecordsGroupedByPeriodResponse<Long> group : groups) {
            Long value = group.get(type);
            if (value != null) day(days, group.getStartTime().toLocalDate()).put(name, value.longValue());
        }
    }

    /** 睡眠算到醒来那天；多个应用都记了同一晚时取最长的那份，避免重复累加 */
    private static void sleep(HealthConnectManager manager, ExecutorService executor, Map<String, JSObject> days) throws Exception {
        ReadRecordsRequestUsingFilters<SleepSessionRecord> request =
            new ReadRecordsRequestUsingFilters.Builder<>(SleepSessionRecord.class)
                .setTimeRangeFilter(new TimeInstantRangeFilter.Builder()
                    .setStartTime(Instant.now().minus(Duration.ofDays(DAYS)))
                    .setEndTime(Instant.now())
                    .build())
                .setPageSize(1000)
                .build();
        ReadRecordsResponse<SleepSessionRecord> response =
            await(receiver -> manager.readRecords(request, executor, receiver));
        Map<LocalDate, Map<String, Long>> totals = new HashMap<>();
        for (SleepSessionRecord record : response.getRecords()) {
            LocalDate date = record.getEndTime().atZone(ZoneId.systemDefault()).toLocalDate();
            String source = record.getMetadata().getDataOrigin().getPackageName();
            long minutes = Duration.between(record.getStartTime(), record.getEndTime()).toMinutes();
            totals.computeIfAbsent(date, key -> new HashMap<>()).merge(source, minutes, Long::sum);
        }
        for (Map.Entry<LocalDate, Map<String, Long>> entry : totals.entrySet()) {
            long longest = 0;
            for (long minutes : entry.getValue().values()) longest = Math.max(longest, minutes);
            day(days, entry.getKey()).put("sleepMinutes", longest);
        }
    }
}
