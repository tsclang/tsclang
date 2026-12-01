#include "runtime.h"

typedef struct { bool has_value; int32_t value; } opt_i32;
typedef struct { String _0; opt_i32 _1; } Config;

int main(void) {
    TSC_INIT();
    Config b = {._0 = STR_LIT("host"), ._1 = {true, 80}};
    tsc_out_i32((int32_t)(b._1.value));
    tsc_out_ch('\n');
    return 0;
}
