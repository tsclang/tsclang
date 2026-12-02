#include "runtime.h"

typedef struct { int32_t _0; double _1; } Tup_i32_f64;

int main(void) {
    TSC_INIT();
    Tup_i32_f64 t = {._0 = 1, ._1 = 2.5};
    tsc_out_i32(t._0);
    tsc_out_ch('\n');
    tsc_out_f64((double)(t._1));
    tsc_out_ch('\n');
    return 0;
}
