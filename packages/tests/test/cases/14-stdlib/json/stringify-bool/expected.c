#include "runtime.h"

int main(void) {
    TSC_INIT();
    const bool b = true;
    const String s = (b) ? STR_LIT("true") : STR_LIT("false");
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
