// The moddle descriptor of the IBM BPM PAL BPMN extension namespace
// (icp:serviceType): read by Lanescope's Bob BPMN reader and written by
// toDiagramXml.

export const ICP_NAMESPACE = 'http://www.ibm.com/xmlns/prod/websphere/ibmbpm/pal/bpmnextension';

/** Moddle descriptor for the IBM BPM PAL BPMN extension. Only what the viewer reads. */
export const icpDescriptor = {
  name: 'IBM BPM PAL BPMN extension',
  prefix: 'icp',
  uri: ICP_NAMESPACE,
  xml: { tagAlias: 'lowerCase' },
  associations: [],
  types: [
    {
      name: 'ServiceTypeHolder',
      isAbstract: true,
      extends: ['bpmn:Task'],
      properties: [{ name: 'serviceType', isAttr: true, type: 'String' }],
    },
  ],
};
