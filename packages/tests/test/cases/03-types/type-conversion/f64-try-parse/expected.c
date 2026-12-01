#include "runtime.h"

typedef struct { bool has_value; double value; } opt_f64;

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("bad");
    const opt_f64 n = tsc_try_parse_f64(s);
    if (!n.has_value) {
        tsc_out_str("null\n");
    } else {
        tsc_out_f64((double)(n.value));
        tsc_out_ch('\n');
    }
    tsc_string_release(s);
    return 0;
}
