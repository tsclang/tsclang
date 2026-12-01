#include "runtime.h"

typedef struct { bool has_value; int32_t value; } opt_i32;

int main(void) {
    TSC_INIT();
    opt_i32 n = tsc_i32_try_parse(STR_LIT("abc"));
    tsc_out_str(n.has_value ? "some" : "null");
    tsc_out_ch('\n');
    return 0;
}
