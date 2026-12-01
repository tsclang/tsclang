#include "runtime.h"

int main(void) {
    TSC_INIT();
    const bool flag = true;
    String label = {0};
    if (flag) { label = STR_LIT("yes"); }
    else if (!flag) { label = STR_LIT("no"); }
    else { label = STR_LIT("unreachable"); }
    tsc_out_string(label);
    tsc_out_ch('\n');
    return 0;
}
