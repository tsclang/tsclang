#include "runtime.h"
#include <stdlib.h>

typedef struct { String name; } Node;
typedef struct { int32_t _refcount; int32_t _weakcount; String name; } ArcNode;
typedef struct { ArcNode * *data; size_t length; size_t capacity; } Array_ArcNode__;
typedef struct { Array_ArcNode__ kids; Node *node; } Holder;

#define tsc_array_free_ArcNode__(arr) do { Array_ArcNode__ *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { ArcNode_free(_a_->data[_i_]); tsc_arc_release(_a_->data[_i_]); }; } if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_ArcNode__(arr, ...) do { Array_ArcNode__ *_a_ = (arr); ArcNode * _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (ArcNode **)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(ArcNode *)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Node Node_new(String n) {
    Node self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static String Node_describe(const Node *self) {
    tsc_string_retain(self->name);
    return self->name;
}

static ArcNode ArcNode_new(String n) {
    ArcNode self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static String ArcNode_describe(const ArcNode *self) {
    tsc_string_retain(self->name);
    return self->name;
}

static void ArcNode_free(ArcNode *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static Holder Holder_new(String n) {
    Holder self = {0};
    tsc_array_free_ArcNode__(&self.kids);
    self.kids = (Array_ArcNode__){0};
    ArcNode *_tsc_arc_0 = tsc_arc_alloc(sizeof(ArcNode));
    *_tsc_arc_0 = ArcNode_new(n);
    _tsc_arc_0->_refcount = 1;
    tsc_array_push_ArcNode__(&self.kids, _tsc_arc_0);
    String _arg_1 = tsc_string_concat(n, STR_LIT("-f"));
    Node *_heap_2 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_2 = Node_new(_arg_1);
    self.node = _heap_2;
    tsc_string_release(_arg_1);
    return self;
}

static void Holder_free(Holder *self) {
    if (!self) return;
    tsc_array_free_ArcNode__(&self->kids);
}

int main(void) {
    TSC_INIT();
    Holder h = Holder_new(STR_LIT("b"));
    tsc_out_string(ArcNode_describe(h.kids.data[0]));
    tsc_out_ch('\n');
    tsc_out_string(Node_describe(h.node));
    tsc_out_ch('\n');
    Holder_free(&h);
    return 0;
}
