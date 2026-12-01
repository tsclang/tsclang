#include "runtime.h"
#include <stdlib.h>

int main(void) {
    TSC_INIT();
    opt_string val = tsc_env_get(STR_LIT("PATH"));
    if (val.has_value) {
        tsc_out_str("has PATH\n");
    } else {
        tsc_out_str("no PATH\n");
    }
    return 0;
}
