#include "runtime.h"

typedef struct { int32_t _0; bool _1; String _2; } tuple_i32_bool_string;

int main(void) {
    TSC_INIT();
    const tuple_i32_bool_string t = {._0 = 5, ._1 = true, ._2 = STR_LIT("ok")};
    tsc_out_i32(t._0);
    tsc_out_ch('\n');
    tsc_out_bool(t._1);
    tsc_out_ch('\n');
    tsc_out_string(t._2);
    tsc_out_ch('\n');
    return 0;
}
