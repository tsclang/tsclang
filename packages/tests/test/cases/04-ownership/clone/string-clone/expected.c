#include "runtime.h"

int main(void) {
    TSC_INIT();
    String s = tsc_string_concat(STR_LIT("bo"), STR_LIT("lt"));
    String t = tsc_string_clone(s);
    tsc_out_string(t);
    tsc_out_ch('\n');
    tsc_string_release(t);
    tsc_string_release(s);
    return 0;
}
