#include "runtime.h"

int main(void) {
    TSC_INIT();
    bool b = true;
    tsc_out_bool(b);
    tsc_out_ch('\n');
    return 0;
}
