#include "runtime.h"

int main(void) {
    TSC_INIT();
    bool flag = true;
    tsc_out_bool(((flag ? 1.0 : 0.0) != tsc_string_to_number(STR_LIT("true"))));
    tsc_out_ch('\n');
    tsc_out_bool(((flag ? 1.0 : 0.0) == tsc_string_to_number(STR_LIT("1"))));
    tsc_out_ch('\n');
    tsc_out_bool(((false ? 1.0 : 0.0) == tsc_string_to_number(STR_LIT(""))));
    tsc_out_ch('\n');
    return 0;
}
