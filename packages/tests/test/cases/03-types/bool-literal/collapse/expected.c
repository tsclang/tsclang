#include "runtime.h"

int main(void) {
    TSC_INIT();
    const bool a = true;
    const bool b = false;
    tsc_out_bool(a);
    tsc_out_ch('\n');
    tsc_out_bool(b);
    tsc_out_ch('\n');
    if (a) tsc_out_str("yes\n");
    return 0;
}
