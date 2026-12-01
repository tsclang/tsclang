#include "runtime.h"

typedef struct { bool has_value; int32_t value; } opt_i32;

int main(void) {
    TSC_INIT();
    opt_i32 x = {false, 0};
    tsc_out_str(x.has_value ? "some" : "null");
    tsc_out_ch('\n');
    x = (opt_i32){true, 10};
    tsc_out_i32((int32_t)(x.value));
    tsc_out_ch('\n');
    x = (opt_i32){false, 0};
    tsc_out_str(x.has_value ? "some" : "null");
    tsc_out_ch('\n');
    return 0;
}
