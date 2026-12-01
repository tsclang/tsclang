#include "runtime.h"

typedef struct { bool has_value; double value; } opt_f64;

int main(void) {
    TSC_INIT();
    opt_f64 x = tsc_parse_float(STR_LIT("abc"));
    tsc_out_str(x.has_value ? "some" : "null");
    tsc_out_ch('\n');
    return 0;
}
