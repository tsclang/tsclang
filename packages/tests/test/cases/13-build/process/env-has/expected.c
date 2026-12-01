#include "runtime.h"
#include <stdlib.h>

int main(void) {
    TSC_INIT();
    const bool haspath = tsc_env_has(STR_LIT("PATH"));
    tsc_out_bool(haspath);
    tsc_out_ch('\n');
    return 0;
}
