#include "runtime.h"

int main(void) {
    TSC_INIT();
    bool a = true | false;
    bool b = false | false;
    tsc_out_bool(a);
    tsc_out_ch('\n');
    tsc_out_bool(b);
    tsc_out_ch('\n');
    return 0;
}
