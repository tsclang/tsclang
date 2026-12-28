#include "runtime.h"

typedef struct { double a; bool b; String s; } _anon_0;

int main(void) {
    TSC_INIT();
    _anon_0 o = {.a = 1, .b = true, .s = STR_LIT("hi")};
    tsc_out_str("{ ");
    tsc_out_str("a: ");
    tsc_out_f64((double)(o.a));
    tsc_out_str(", b: ");
    tsc_out_bool(o.b);
    tsc_out_str(", s: ");
    tsc_out_ch('\'');
    tsc_out_string(o.s);
    tsc_out_ch('\'');
    tsc_out_str(" }");
    tsc_out_ch('\n');
    return 0;
}
