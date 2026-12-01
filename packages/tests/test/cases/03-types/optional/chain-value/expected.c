#include "runtime.h"

typedef struct { bool has_value; int32_t value; } opt_i32;

int main(void) {
    TSC_INIT();
    opt_i32 x = {true, 42};
    opt_string y = x.has_value ? (opt_string){true, tsc_i32_to_string(x.value)} : (opt_string){false, STR_LIT("")};
    tsc_out_str(y.has_value ? y.value.data : "null");
    tsc_out_ch('\n');
    return 0;
}
