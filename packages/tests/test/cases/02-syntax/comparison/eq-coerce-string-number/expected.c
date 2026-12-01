#include "runtime.h"

int main(void) {
    TSC_INIT();
    String s = STR_LIT("1");
    tsc_out_bool((tsc_string_to_number(s) == (double)(1)));
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
