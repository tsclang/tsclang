#include "runtime.h"

typedef struct { bool has_value; double value; } opt_f64;

int main(void) {
    TSC_INIT();
    opt_f64 x = tsc_parse_float(STR_LIT("0xFF"));
    opt_f64 y = tsc_parse_float(STR_LIT("0b1010"));
    opt_f64 z = tsc_parse_float(STR_LIT("0o77"));
    tsc_out_f64((double)(x.value));
    tsc_out_ch('\n');
    tsc_out_f64((double)(y.value));
    tsc_out_ch('\n');
    tsc_out_f64((double)(z.value));
    tsc_out_ch('\n');
    return 0;
}
