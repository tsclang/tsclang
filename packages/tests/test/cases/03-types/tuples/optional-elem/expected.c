#include "runtime.h"

typedef struct { bool has_value; int32_t value; } opt_i32;
typedef struct { String _0; opt_i32 _1; } Config;

int main(void) {
    TSC_INIT();
    Config a = {._0 = STR_LIT("localhost"), ._1 = {false, 0}};
    Config b = {._0 = STR_LIT("localhost"), ._1 = {true, 8080}};
    tsc_out_string(a._0);
    tsc_out_ch('\n');
    tsc_out_i32((int32_t)(b._1.value));
    tsc_out_ch('\n');
    return 0;
}
