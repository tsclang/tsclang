#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int8_t a = INT8_MAX;
    const int8_t b = INT8_MIN;
    const int16_t c = INT16_MAX;
    const int16_t d = INT16_MIN;
    const int32_t e = INT32_MAX;
    const int32_t f = INT32_MIN;
    const int64_t g = INT64_MAX;
    const int64_t h = INT64_MIN;
    const uint8_t i = UINT8_MAX;
    const uint16_t j = UINT16_MAX;
    const uint32_t k = UINT32_MAX;
    const uint64_t l = UINT64_MAX;
    const int64_t safeMax = 9007199254740991LL;
    const int64_t safeMin = (-9007199254740991LL);
    tsc_out_i32((int32_t)a);
    tsc_out_ch(' ');
    tsc_out_i32((int32_t)b);
    tsc_out_ch('\n');
    tsc_out_i32((int32_t)c);
    tsc_out_ch(' ');
    tsc_out_i32((int32_t)d);
    tsc_out_ch('\n');
    tsc_out_i32(e);
    tsc_out_ch(' ');
    tsc_out_i32(f);
    tsc_out_ch('\n');
    tsc_out_i64(g);
    tsc_out_ch(' ');
    tsc_out_i64(h);
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)i);
    tsc_out_ch(' ');
    tsc_out_u32((unsigned)j);
    tsc_out_ch('\n');
    tsc_out_u32(k);
    tsc_out_ch(' ');
    tsc_out_u64(l);
    tsc_out_ch('\n');
    tsc_out_i64(safeMax);
    tsc_out_ch('\n');
    tsc_out_i64(safeMin);
    tsc_out_ch('\n');
    return 0;
}
