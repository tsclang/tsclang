#include "runtime.h"

typedef struct { TscError _base; } IOError;
typedef struct { bool ok; union { String value; IOError error; }; } Result_string_IOError;

static IOError IOError_new(String msg) {
    IOError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_string_IOError readFile_string(String path) {
    return (Result_string_IOError){.ok = false, .error = IOError_new(STR_LIT("not found"))};
}

int main(void) {
    TSC_INIT();
    return 0;
}
