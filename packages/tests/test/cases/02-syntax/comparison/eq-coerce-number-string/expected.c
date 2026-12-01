#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool(((double)(1) == tsc_string_to_number(STR_LIT("1"))));
    tsc_out_ch('\n');
    tsc_out_bool(((double)(1) == tsc_string_to_number(STR_LIT("2"))));
    tsc_out_ch('\n');
    return 0;
}
