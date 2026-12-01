#include "runtime.h"

typedef struct { int32_t _0; String _1; } tuple_i32_string;

int main(void) {
    TSC_INIT();
    tuple_i32_string pair = {._0 = 1, ._1 = STR_LIT("hello")};
    tsc_out_i32(pair._0);
    tsc_out_ch('\n');
    tsc_out_string(pair._1);
    tsc_out_ch('\n');
    return 0;
}
