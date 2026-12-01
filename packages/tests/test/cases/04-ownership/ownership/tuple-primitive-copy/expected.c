#include "runtime.h"

typedef struct { int32_t _0; double _1; } tuple_i32_f64;

int main(void) {
    TSC_INIT();
    tuple_i32_f64 pair = {._0 = 1, ._1 = 2.0};
    tuple_i32_f64 b = pair;
    tsc_out_i32(b._0);
    tsc_out_ch('\n');
    tsc_out_f64((double)(b._1));
    tsc_out_ch('\n');
    tsc_out_i32(pair._0);
    tsc_out_ch('\n');
    return 0;
}
