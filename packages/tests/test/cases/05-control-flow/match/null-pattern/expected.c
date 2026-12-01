#include "runtime.h"

typedef struct { bool has_value; int32_t value; } opt_i32;

int main(void) {
    TSC_INIT();
    opt_i32 x = {false, 0};
    String msg = {0};
    if (!x.has_value) { msg = STR_LIT("nothing"); }
    else { msg = STR_LIT("value"); }
    tsc_out_string(msg);
    tsc_out_ch('\n');
    return 0;
}
