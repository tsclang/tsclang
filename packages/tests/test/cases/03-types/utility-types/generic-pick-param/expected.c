#include "runtime.h"

typedef struct { String name; } _pick_name;

void logName__pick_name(_pick_name obj) {
    tsc_out_string(obj.name);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    logName__pick_name((_pick_name){.name = STR_LIT("Alice")});
    return 0;
}
