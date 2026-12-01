#include "runtime.h"

typedef enum { Status_Ok = 0 } Status;
static const char *Status_strings[] = { "OK" };

int main(void) {
    TSC_INIT();
    tsc_out_str(Status_strings[(int)Status_Ok]);
    tsc_out_ch('\n');
    return 0;
}
