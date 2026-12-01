#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("A");
    const String nl = STR_LIT("\n");
    const String tab = STR_LIT("\t");
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_out_string(nl);
    tsc_out_ch('\n');
    tsc_out_string(tab);
    tsc_out_ch('\n');
    tsc_string_release(tab);
    tsc_string_release(nl);
    tsc_string_release(s);
    return 0;
}
